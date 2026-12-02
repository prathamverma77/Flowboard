import express from "express";
// import cors from "cors";

//Import route handlers
import authRoutes from "./src/routes/auth";
import orgRoutes from "./src/routes/organization";
import boardRoutes from "./src/routes/board";
import sectionroutes from "./src/routes/section";
import issueRoutes from "./src/routes/issue";
import commentRoutes from "./src/routes/comments";

const app = express();
const PORT = process.env.PORT || 3001;

//global middleware
// app.use(cors());
app.use(express.json());

//Mount of routes matching with whiteboard
app.use("/", authRoutes);
app.use("/", orgRoutes);
app.use("/", boardRoutes);
app.use("/", sectionroutes);
app.use("/", issueRoutes);
app.use("/", commentRoutes);

app.listen(PORT, () => {
    console.log(`Flowboard REST API is litenning on port ${PORT}`)
});