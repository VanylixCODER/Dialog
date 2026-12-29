// The window with the camera and the editor in it (open.ts opens it).
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { closeStudio, useStudio } from "./open";
import { Camera } from "./Camera";
import { Editor } from "./Editor";
import { tidy } from "./draw";
import "../styles/edit.css";

export function Studio() {
  const job = useStudio((s) => s.job);
  useEffect(() => { if (!job) tidy(); }, [job]);
  return createPortal(<AnimatePresence>{job && <motion.div key="ed" className="ed-veil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.14 } }} transition={{ duration: 0.18 }}>{job.file ? <Editor key={job.file.name + job.file.lastModified} job={job} /> : <Camera job={job} onClose={closeStudio} />}</motion.div>}</AnimatePresence>, document.body);
}
