import { Router } from 'express';
import {
  importMembersController,
  memberJobController,
  listMembersController,
  mergeMemberController,
  pendingMembersController,
} from '../../controllers/memberController.js';

const router = Router();

router.post('/bulk/members/import', (req, res, next) => {
  importMembersController(req, res).catch(next);
});
router.get('/members/jobs/:jobId', (req, res, next) => {
  memberJobController(req, res).catch(next);
});
router.get('/members', (req, res, next) => {
  listMembersController(req, res).catch(next);
});
router.post('/members/merge', (req, res, next) => {
  mergeMemberController(req, res).catch(next);
});
router.get('/members/pending', (req, res, next) => {
  pendingMembersController(req, res).catch(next);
});

export default router;
