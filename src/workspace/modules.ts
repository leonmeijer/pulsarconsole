import { createContext } from "react";
import type { WorkspaceModule } from "./registry";

export interface ModuleRegistration {
    module: WorkspaceModule;
    origin: string;
    entry: string;
}

// Registrations are supplied by the shell owner, never a URL parameter.
export const Modules = createContext<readonly ModuleRegistration[]>([]);
