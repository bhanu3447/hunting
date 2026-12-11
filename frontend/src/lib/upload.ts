export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const RESUME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export interface UploadCheck {
  ok: boolean;
  error?: string;
  ext?: string;
  mime?: string;
}

/** Extension, MIME and size must all agree (the bucket enforces MIME + size again). */
export function validateResume(file: { name: string; type: string; size: number }): UploadCheck {
  const m = /\.([a-z0-9]+)$/i.exec(file.name);
  const ext = m?.[1].toLowerCase();
  if (!ext || !(ext in RESUME_TYPES)) return { ok: false, error: 'Only .pdf or .docx files are allowed' };
  if (file.type !== RESUME_TYPES[ext]) return { ok: false, error: `File type ${file.type || 'unknown'} does not match .${ext}` };
  if (file.size <= 0) return { ok: false, error: 'File is empty' };
  if (file.size > MAX_RESUME_BYTES) return { ok: false, error: 'File is larger than 5 MB' };
  return { ok: true, ext, mime: RESUME_TYPES[ext] };
}
