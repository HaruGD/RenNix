import type { Diagnostic } from "../models/diagnostic.js";
import type { RnxProject } from "../models/project.js";

export class CheckerService {
  check(project: RnxProject): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];

    if (!project.name.trim()) {
      diagnostics.push({
        severity: "error",
        message: "Project name is required."
      });
    }

    if (diagnostics.length === 0) {
      diagnostics.push({
        severity: "info",
        message: "No issues found."
      });
    }

    return diagnostics;
  }
}
