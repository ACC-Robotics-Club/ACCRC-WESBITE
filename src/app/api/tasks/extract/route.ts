/**
 * POST /api/tasks/extract
 * Admin-only. Reads an uploaded Facebook content schedule (PDF, DOCX, XLSX,
 * CSV, TXT) and asks OpenRouter AI to convert it into structured JSON.
 * The AI is told never to invent missing values; unclear fields are flagged.
 */
import { HttpError, requireAdmin } from '@/lib/server/firebaseRest';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = ['pdf', 'docx', 'xlsx', 'xls', 'csv', 'txt'];

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function extractText(file: File, ext: string): Promise<string> {
  const buffer = Buffer.from(await file.arrayBuffer());
  if (ext === 'txt' || ext === 'csv') {
    return buffer.toString('utf8');
  }
  if (ext === 'pdf') {
    const mod = await import('pdf-parse/lib/pdf-parse.js');
    const result = await mod.default(buffer);
    return result.text || '';
  }
  if (ext === 'docx') {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ buffer });
    return result.value || '';
  }
  if (ext === 'xlsx' || ext === 'xls') {
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    return workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      return `### Sheet: ${name}\n${sheet ? XLSX.utils.sheet_to_csv(sheet) : ''}`;
    }).join('\n\n');
  }
  throw new HttpError(400, 'Unsupported file type. Upload PDF, DOCX, XLSX, CSV or TXT.');
}

const SYSTEM_PROMPT = `You read a Facebook content schedule and convert it into structured JSON for a task-management system.
Return ONLY a JSON object with this exact shape:
{
  "campaignName": string,
  "posts": [
    {
      "title": string,
      "description": string,
      "pageName": string,
      "category": string,
      "publicationDate": string,
      "publicationTime": string,
      "designInstructions": string,
      "captionRequirements": string,
      "specialInstructions": string,
      "notes": string,
      "ambiguous": string[]
    }
  ],
  "warnings": string[]
}

Rules:
- NEVER invent or guess information. If a value is not clearly present in the document, use an empty string "".
- publicationDate must be YYYY-MM-DD only when the full date (year, month, day) is clearly stated. If the year or day is missing or unclear, use "" and add an explanation to that post's "ambiguous" array.
- publicationTime must be 24-hour HH:mm only when clearly stated. If it is vague (for example "evening" or "morning") or missing, use "" and mention it in "ambiguous" if vague.
- If the schedule has a year elsewhere in the document that clearly applies to the dates, you may use it; otherwise do not guess.
- Each row or entry that describes one Facebook post becomes one item in "posts".
- Keep instruction text close to the original wording. Do not shorten important requirements.
- "ambiguous" lists anything unclear, conflicting or unreadable in that row. "warnings" lists document-level issues.
- If the document is not a content schedule, return campaignName "", posts [], and a warning explaining why.`;

interface ExtractedPost {
  title: string;
  description: string;
  pageName: string;
  category: string;
  publicationDate: string;
  publicationTime: string;
  designInstructions: string;
  captionRequirements: string;
  specialInstructions: string;
  notes: string;
  ambiguous: string[];
}

const text = (value: unknown, max = 4000) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const stringList = (value: unknown) => (Array.isArray(value) ? value.map((v) => text(v, 300)).filter(Boolean).slice(0, 20) : []);

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return '';
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh > 23 || mm > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizeResult(raw: unknown) {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawPosts = Array.isArray(source.posts) ? source.posts : [];
  const posts: ExtractedPost[] = rawPosts.slice(0, 100).map((item) => {
    const p = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const ambiguous = stringList(p.ambiguous);
    let date = text(p.publicationDate, 20);
    if (date && !isValidDate(date)) {
      ambiguous.push(`Unclear publication date in the document: "${date}"`);
      date = '';
    }
    let timeValue = text(p.publicationTime, 20);
    if (timeValue && !normalizeTime(timeValue)) {
      ambiguous.push(`Unclear publication time in the document: "${timeValue}"`);
      timeValue = '';
    } else {
      timeValue = normalizeTime(timeValue);
    }
    if (!date && !ambiguous.some((n) => /date/i.test(n))) ambiguous.push('Publication date is missing or not clearly stated.');
    return {
      title: text(p.title, 300),
      description: text(p.description),
      pageName: text(p.pageName, 200),
      category: text(p.category, 120),
      publicationDate: date,
      publicationTime: timeValue,
      designInstructions: text(p.designInstructions),
      captionRequirements: text(p.captionRequirements),
      specialInstructions: text(p.specialInstructions),
      notes: text(p.notes),
      ambiguous: ambiguous.slice(0, 12),
    };
  });
  return {
    campaignName: text(source.campaignName, 200),
    posts,
    warnings: stringList(source.warnings),
  };
}

async function askOpenRouter(documentText: string, origin: string): Promise<unknown> {
  const keys = [process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_API_KEY_2]
    .map((key) => key?.trim())
    .filter((key): key is string => Boolean(key));
  if (!keys.length) {
    throw new HttpError(503, 'OpenRouter API key is not set. Add OPENROUTER_API_KEY to Vercel environment variables.');
  }
  const model = process.env.OPENROUTER_MODEL?.trim() || 'openai/gpt-4o-mini';
  let lastProblem = 'AI service did not respond.';

  for (const key of keys) {
    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': origin,
          'X-Title': 'SKRC Task Management',
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `Facebook content schedule document:\n\n${documentText}` },
          ],
        }),
        signal: AbortSignal.timeout(50_000),
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 300);
        if (response.status === 402) {
          lastProblem = 'The OpenRouter account has no remaining credits. Add credits at openrouter.ai/settings/credits (or set OPENROUTER_MODEL to a free model), then try again.';
        } else if (response.status === 401) {
          lastProblem = 'The OpenRouter API key was rejected. Check OPENROUTER_API_KEY on the server.';
        } else if (response.status === 429) {
          lastProblem = 'OpenRouter rate limit reached. Wait a minute and try again.';
        } else {
          lastProblem = `OpenRouter returned ${response.status}${detail ? `: ${detail}` : ''}`;
        }
        continue;
      }
      const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const content = body.choices?.[0]?.message?.content || '';
      const cleaned = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start === -1 || end === -1) {
        lastProblem = 'AI returned an unreadable response.';
        continue;
      }
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch (error) {
      lastProblem = (error as Error)?.message || 'OpenRouter request failed.';
    }
  }
  throw new HttpError(502, `AI schedule extraction failed. ${lastProblem}`);
}

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return json({ error: 'Please choose a schedule file to upload.' }, 400);
    if (file.size === 0) return json({ error: 'The uploaded file is empty.' }, 400);
    if (file.size > MAX_BYTES) return json({ error: 'The file is larger than 10 MB. Split the schedule or upload a smaller file.' }, 413);
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED.includes(ext)) {
      return json({ error: 'Unsupported file type. Upload PDF, DOCX, XLSX, CSV or TXT.' }, 400);
    }

    let documentText = '';
    try {
      documentText = (await extractText(file, ext)).trim();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      return json({ error: `Could not read this ${ext.toUpperCase()} file. ${(error as Error)?.message || ''}`.trim() }, 422);
    }
    if (!documentText) {
      return json({ error: 'No readable text was found in the file. Scanned image PDFs are not supported.' }, 422);
    }
    const clipped = documentText.slice(0, 45_000);
    const origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') || new URL(request.url).origin;
    const raw = await askOpenRouter(clipped, origin);
    const result = normalizeResult(raw);
    return json({
      ...result,
      source: { fileName: file.name, fileType: ext, characters: documentText.length, truncated: documentText.length > clipped.length },
    });
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error('Schedule extraction failed.', error);
    return json({ error: 'Schedule extraction failed. Please try again.' }, 500);
  }
}
