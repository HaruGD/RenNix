export type DiagnosticSeverity = "info" | "warning" | "error";

export interface Diagnostic {
  severity: DiagnosticSeverity;
  message: string;
  filePath?: string;
  line?: number;
}
