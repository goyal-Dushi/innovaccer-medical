import { Router } from 'express';
import { tenantConfigController } from '../../controllers/tenantController.js';

const router = Router();

router.get('/tenant/config', (req, res, next) => {
  tenantConfigController(req, res).catch(next);
});

export default router;
