import { Router } from 'express';
import {
  importMembersController,
  pendingMembersController,
  syncMembersController,
} from '../../controllers/memberController.js';

const router = Router();

router.post('/bulk/members/import', (req, res, next) => {
  importMembersController(req, res).catch(next);
});
router.get('/members/sync', (req, res, next) => {
  syncMembersController(req, res).catch(next);
});
router.get('/members/pending', (req, res, next) => {
  pendingMembersController(req, res).catch(next);
});

export default router;
