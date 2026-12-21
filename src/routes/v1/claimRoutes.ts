import { Router } from "express";
import {
  claimJobController,
  confirmMappingsController,
  draftClaimsController,
  listClaimsController,
  recentClaimsController,
} from "../../controllers/claimController.js";

const router = Router();

router.post("/claims/recent", (req, res, next) => {
  recentClaimsController(req, res).catch(next);
});
router.get("/claims/jobs/:jobId", (req, res, next) => {
  claimJobController(req, res).catch(next);
});
// get all draft claims for a tenant
router.get("/claims/drafts", (req, res, next) => {
  draftClaimsController(req, res).catch(next);
});
router.post("/claims/confirm-mappings", (req, res, next) => {
  confirmMappingsController(req, res).catch(next);
});
// get all claims for a tenant
router.get("/claims", (req, res, next) => {
  listClaimsController(req, res).catch(next);
});

export default router;
