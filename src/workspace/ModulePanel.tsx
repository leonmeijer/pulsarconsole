import { useContext } from "react";
import { Navigate, useParams } from "react-router-dom";
import { useTheme } from "@/context/ThemeContext";
import { Embedded } from "./guest";
import { Modules } from "./modules";
import WorkspaceFrame from "./WorkspaceFrame";

export default function ModulePanel() {
    const { moduleId } = useParams();
    const modules = useContext(Modules);
    const embedded = useContext(Embedded);
    const { resolvedMode } = useTheme();
    const registration = modules.find(item => item.module.id === moduleId);
    if (!registration || embedded) return <Navigate to="/dashboard" replace />;
    const { module, origin, entry } = registration;
    const language = document.documentElement.lang.split("-")[0];
    return <WorkspaceFrame key={module.id} module={module} origin={origin} path={entry}
        theme={resolvedMode} locale={language === "nl" || language === "de" ? language : "en"} />;
}
