import { Router } from 'express';
import { syncClaimsController, syncMembersController } from '../../controllers/syncController.js';

const router = Router();

router.post('/sync/members/:page', (req, res, next) => {
  syncMembersController(req, res).catch(next);
});
router.post('/sync/claims', (req, res, next) => {
  syncClaimsController(req, res).catch(next);
});

export default router;
