import { Router } from "express";
import { validateMid } from "../middlewares/validarMiddleware.js";
import { verificarAdmin, verificarAdminOrDirectivo } from "../middlewares/verificarUser.js";
import { registrarUsuario, loginUsuario, logout, profile} from "../controllers/usuarios.controller.js"; 
import { loginSchema, registroSchema } from "../schemas/usuarios.schemas.js"; 
import { authToken } from "../middlewares/validarToken.js"; 
import { updateUserByPin } from "../models/profile.model.js"; 
import { updatePinSchema } from "../schemas/usuarios.schemas.js";
import { getAllNoticias, getNoticiaById, createNoticia, updateNoticia, deleteNoticia, sincronizarNoticiasElastic } from "../controllers/noticias.controller.js";
import { getUsuarios, createUsuario, updateUsuario, updateUsuarioActivo, deleteUsuario } from "../controllers/crud_usuarios.controller.js";
import { buscarNoticiasElastic } from "../services/elasticService.js";
import { createReporteSoporte, getMisReportes, getMensajesPorReporte, enviarMensajeChat, getReportesAdmin, cambiarEstadoReporte } from "../controllers/soporte.controller.js";
import { chunkMulter, generarUrlPreasignada, recibirBloqueMultipart } from '../controllers/uploads.controller.js';

const router = Router();

// Autenticación
router.post('/usuarios/registro', validateMid(registroSchema), registrarUsuario); 
router.post('/usuarios/login', validateMid(loginSchema), loginUsuario); 
router.post('/logout', logout); 
router.get('/usuarios/perfil', authToken, profile); 

// Actualización de PIN protegido
router.put('/usuarios/update/:id', validateMid(updatePinSchema), updateUserByPin); 

// Usuarios CRUD (solo para Admin)
router.get('/usuarios', authToken, getUsuarios);
router.post('/usuarios', validateMid(registroSchema), createUsuario);
router.put('/usuarios/:id', updateUsuario);
router.patch('/usuarios/:id/activo', updateUsuarioActivo);
router.delete('/usuarios/:id', deleteUsuario);

// Noticias
router.get('/noticias', getAllNoticias);
// GET /api/noticias/proxy-imagen?url=...
router.get('/proxy-imagen', async (req, res) => {
  const { url } = req.query;
  if (!url || !url.startsWith('http')) {
    return res.status(400).send('URL inválida');
  }

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });

    if (!response.ok) {
      return res.status(response.status).send('No se pudo obtener la imagen');
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const buffer = Buffer.from(await response.arrayBuffer());

    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'public, max-age=86400');
    res.send(buffer);
  } catch (error) {
    res.status(502).send('Error al cargar imagen externa');
  }
});
router.get('/noticias/:id', getNoticiaById);
router.post('/noticias/crear', authToken, createNoticia);
router.put('/noticias/update/:id', updateNoticia);
router.delete('/noticias/delete/:id', deleteNoticia);
// Sincronización con Elasticsearch
router.post('/noticias/sincronizar-elastic', sincronizarNoticiasElastic);

// Soporte / Chat
router.post('/soporte', createReporteSoporte);
router.get('/soporte/mis-reportes/:usuario_id', getMisReportes);
router.get('/soporte/admin/todos', getReportesAdmin);
router.get('/soporte/:reporte_id/mensajes', getMensajesPorReporte);
router.post('/soporte/:reporte_id/mensajes', enviarMensajeChat);
router.patch('/soporte/:reporte_id/estado', cambiarEstadoReporte);

// Endpoint para el autocompletado en el Header
router.get('/noticias/buscar/search', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || q.trim() === '') {
      return res.json([]);
    }
    const resultados = await buscarNoticiasElastic(q);
    res.json(resultados);
  } catch (error) {
    res.status(500).json({ error: 'Error procesando la búsqueda' });
  }
});

// Subida fragmentada con URL preasignada
router.post('/uploads/presign', generarUrlPreasignada);
router.post('/uploads/chunk/:uploadId', chunkMulter, recibirBloqueMultipart);

export default router;