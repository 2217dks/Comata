import { Router, type IRouter } from "express";
import healthRouter from "./health";
import notebooksRouter from "./notebooks";
import runsRouter from "./runs";
import aiRouter from "./ai";
import storageRouter from "./storage";
import collaborationRouter from "./collaboration";

const router: IRouter = Router();

router.use(healthRouter);
router.use(notebooksRouter);
router.use(collaborationRouter);
router.use(runsRouter);
router.use(aiRouter);
router.use(storageRouter);

export default router;
