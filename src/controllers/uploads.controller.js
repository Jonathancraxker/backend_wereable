import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import multer from 'multer';

const JWT_SECRET = process.env.JWT_SECRET || 'doriga_presign_secret_key';
const UPLOADS_DIR = path.resolve('uploads');
const TMP_DIR = path.join(UPLOADS_DIR, 'tmp');

if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

// Multer en memoria para recibir cada bloque multipart
export const chunkMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 } // máx 5MB por bloque
}).single('chunk');

// 1. Generar URL preasignada y consultar checkpoints existentes
export const generarUrlPreasignada = (req, res) => {
  try {
    const { fileHash, fileName, mimeType, totalChunks } = req.body;

    if (!fileHash || !fileName || !totalChunks) {
      return res.status(400).json({ message: 'Faltan metadatos del archivo.' });
    }

    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png'];
    if (mimeType && !allowedTypes.includes(mimeType.toLowerCase())) {
      return res.status(400).json({ message: 'Solo se permiten imágenes .jpg y .png' });
    }

    // Usamos el fileHash como uploadId para permitir reanudación tras corte de red
    const safeHash = fileHash.replace(/[^a-zA-Z0-9_-]/g, '');
    const chunkDir = path.join(TMP_DIR, safeHash);
    if (!fs.existsSync(chunkDir)) {
      fs.mkdirSync(chunkDir, { recursive: true });
    }

    // Revisamos qué bloques ya llegaron antes (checkpoints en servidor)
    const uploadedChunks = fs
      .readdirSync(chunkDir)
      .filter((f) => f.startsWith('chunk_'))
      .map((f) => parseInt(f.replace('chunk_', ''), 10))
      .filter((n) => !isNaN(n))
      .sort((a, b) => a - b);

    // Firmamos la URL preasignada válida por 15 minutos
    const signature = jwt.sign(
      { uploadId: safeHash, fileName, totalChunks: Number(totalChunks) },
      JWT_SECRET,
      { expiresIn: '15m' }
    );

    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.get('host');
    const presignedUrl = `${protocol}://${host}/api/uploads/chunk/${safeHash}?sig=${signature}`;

    return res.json({
      uploadId: safeHash,
      presignedUrl,
      uploadedChunks
    });
  } catch (error) {
    console.error('Error en presign:', error);
    return res.status(500).json({ message: 'Error al generar URL preasignada.' });
  }
};

// 2. Recibir cada fragmento multipart/form-data y ensamblar al completar
export const recibirBloqueMultipart = (req, res) => {
  try {
    const { uploadId } = req.params;
    const { sig } = req.query;
    const chunkIndex = Number(req.body.chunkIndex);
    const totalChunks = Number(req.body.totalChunks);

    if (!sig) {
      return res.status(401).json({ message: 'Firma de URL preasignada faltante.' });
    }

    let decoded;
    try {
      decoded = jwt.verify(sig, JWT_SECRET);
    } catch {
      return res.status(403).json({ message: 'URL preasignada inválida o expirada.' });
    }

    if (decoded.uploadId !== uploadId || !req.file) {
      return res.status(400).json({ message: 'Fragmento o identificador inválido.' });
    }

    const chunkDir = path.join(TMP_DIR, uploadId);
    if (!fs.existsSync(chunkDir)) {
      fs.mkdirSync(chunkDir, { recursive: true });
    }

    // Guardamos el fragmento actual (Checkpoint en disco)
    const chunkPath = path.join(chunkDir, `chunk_${chunkIndex}`);
    fs.writeFileSync(chunkPath, req.file.buffer);

    // Verificamos si ya están todos los fragmentos
    const existingChunks = fs
      .readdirSync(chunkDir)
      .filter((f) => f.startsWith('chunk_'));

    if (existingChunks.length < totalChunks) {
      return res.json({
        completed: false,
        confirmedChunk: chunkIndex,
        progress: Math.round((existingChunks.length / totalChunks) * 100)
      });
    }

    // Ensamblar archivo final en /uploads
    const ext = path.extname(decoded.fileName) || '.jpg';
    const finalFileName = `${Date.now()}_${uploadId.slice(0, 10)}${ext}`;
    const finalFilePath = path.join(UPLOADS_DIR, finalFileName);

    const writeStream = fs.createWriteStream(finalFilePath);
    for (let i = 0; i < totalChunks; i++) {
      const partBuffer = fs.readFileSync(path.join(chunkDir, `chunk_${i}`));
      writeStream.write(partBuffer);
    }
    writeStream.end();

    writeStream.on('finish', () => {
      // Limpiamos los fragmentos temporales
      fs.rmSync(chunkDir, { recursive: true, force: true });
      return res.json({
        completed: true,
        confirmedChunk: chunkIndex,
        progress: 100,
        url: `/uploads/${finalFileName}`
      });
    });

    writeStream.on('error', (err) => {
      console.error('Error ensamblando archivo:', err);
      return res.status(500).json({ message: 'Error al ensamblar la imagen.' });
    });
  } catch (error) {
    console.error('Error en recibirBloqueMultipart:', error);
    return res.status(500).json({ message: 'Error procesando fragmento.' });
  }
};