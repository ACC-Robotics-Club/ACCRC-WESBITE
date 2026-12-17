'use client';

import { ExternalLink, FileText, Image as ImageIcon, Link2, MessageSquare } from 'lucide-react';
import { formatDateTime } from '@/lib/taskCore';
import type { Submission } from '@/lib/taskSystem';

function isImageName(name: string, url: string): boolean {
  return /\.(png|jpe?g|webp|gif)(\?|$)/i.test(name) || /\.(png|jpe?g|webp)(\?|$)/i.test(url);
}

export default function SubmissionItem({ submission, showMember = false }: { submission: Submission; showMember?: boolean }) {
  return (
    <div className="rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded border border-[#cfc9bc] bg-[#ede7da] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#3a3530]">
            v{submission.version || 1}
          </span>
          <span className="font-mono text-[11px] text-[#6b6258]">{formatDateTime(submission.createdAt)}</span>
          {showMember && <span className="text-xs font-semibold text-[#141210]">{submission.memberName}</span>}
          <span className="rounded border border-[#cfc9bc] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-[#6b6258]">{submission.submissionType}</span>
        </div>
      </div>

      <div className="mt-2 space-y-2 text-sm">
        {submission.fileUrl && (
          <div>
            <a
              href={submission.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[#c94030] underline"
            >
              {isImageName(submission.fileName, submission.fileUrl) ? <ImageIcon size={14} /> : <FileText size={14} />}
              {submission.fileName || 'Submitted file'} <ExternalLink size={12} />
            </a>
            {isImageName(submission.fileName, submission.fileUrl) && (
              <a href={submission.fileUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={submission.fileUrl} alt={submission.fileName || 'Submitted image'} className="max-h-64 rounded border border-[#cfc9bc] object-contain" loading="lazy" />
              </a>
            )}
          </div>
        )}
        {submission.driveUrl && (
          <a href={submission.driveUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 break-all font-semibold text-[#1d5fa8] underline">
            <Link2 size={14} /> Google Drive link <ExternalLink size={12} />
          </a>
        )}
        {submission.captionText && (
          <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-2.5">
            <p className="mb-1 font-mono text-[10px] font-bold uppercase tracking-wider text-[#6b6258]">Caption</p>
            <p className="whitespace-pre-wrap text-sm text-[#141210]">{submission.captionText}</p>
          </div>
        )}
        {submission.comments && (
          <p className="flex items-start gap-1.5 text-xs text-[#3a3530]">
            <MessageSquare size={13} className="mt-0.5 shrink-0" />
            <span><strong>Comments:</strong> {submission.comments}</span>
          </p>
        )}
      </div>
    </div>
  );
}
