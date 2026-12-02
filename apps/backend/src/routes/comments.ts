import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);


// //POST ROUTER TO ADD COMMENT
// router.post("/comment", async(req:AuthRequest, res) =>{
//     try{
//         const {issueId, content} = req.body;
//         const userId = req.userId;

//         if(!issueId || !content) {
//             return res.status(400).json({
//                 error:"issueId and content is required"
//             });
//         }
//         //once model comment is in prisma
//         const comment = await prisma.comment.create({
//             data: {issueId ,userId, content}
//         });
//         return res.status(201).json({
//             message:"comment created", comment
//         });
//     } catch(err) {
//         return res.status(500).json({
//             error:"Failed to post comment"
//         });
//     }
// });

// //PUT ROUTER TO EDIT THE COMMENT
// router.put("/comment", async (req: AuthRequest, res) => {
//   try {
//     const { commentId, content } = req.body;
//     return res.status(200).json({ message: "Comment updated" });
//   } catch (err) {
//     return res.status(500).json({ error: "Failed to update comment" });
//   }
// });

// // DELETE /comment - Delete comment
// router.delete("/comment/:commentId", async (req: AuthRequest, res) => {
//   try {
//     const { commentId } = req.params;
//     const userId = req.userId;

//     const existing = await prisma.comment.findUnique({
//       where: { id: commentId },
//     });
//     if (!existing) {
//       return res.status(404).json({ error: "Comment not found" });
//     }

//     // Only the author (or an admin) can delete
//     if (existing.userId !== userId /* && !req.isAdmin */) {
//       return res.status(403).json({ error: "Not allowed to delete this comment" });
//     }

//     await prisma.comment.delete({ where: { id: commentId } });

//     return res.status(200).json({ message: "Comment deleted" });
//   } catch (err) {
//     return res.status(500).json({ error: "Failed to delete comment" });
//   }
// });

export default router;