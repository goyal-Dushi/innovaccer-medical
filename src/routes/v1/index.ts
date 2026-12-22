import { Router } from 'express';
import { tenantMiddleware, outreachTenantMiddleware } from '../../middleware/tenant.js';
import { outreachController } from '../../controllers/outreachController.js';
import memberRoutes from './memberRoutes.js';
import claimRoutes from './claimRoutes.js';
import tenantRoutes from './tenantRoutes.js';
import syncRoutes from './syncRoutes.js';

const router = Router();

router.get('/outreach', outreachTenantMiddleware, (req, res, next) => {
  outreachController(req, res).catch(next);
});

router.use(tenantMiddleware);
router.use(memberRoutes);
router.use(claimRoutes);
router.use(tenantRoutes);
router.use(syncRoutes);

export default router;
