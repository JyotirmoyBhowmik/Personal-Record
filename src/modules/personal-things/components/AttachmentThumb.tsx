import React, { useEffect, useState } from 'react';
import { Backpack, FileText } from 'lucide-react';
import type { PersonalThingAttachment } from '../types';

export function useBlobUrl(blob?: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [blob]);

  return url;
}

interface AttachmentThumbProps {
  attachment?: PersonalThingAttachment;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export const AttachmentThumb: React.FC<AttachmentThumbProps> = ({
  attachment,
  alt,
  className = 'w-full h-full object-cover',
  fallbackLabel,
}) => {
  const isImage = Boolean(attachment && attachment.mimeType.startsWith('image/'));
  const url = useBlobUrl(isImage ? attachment?.blob : null);

  if (url) {
    return <img src={url} alt={alt} className={className} loading="lazy" />;
  }

  if (attachment?.mimeType === 'application/pdf') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 gap-1 p-2">
        <FileText className="w-6 h-6" />
        <span className="text-[11px] font-medium truncate max-w-full">PDF</span>
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800/60 text-slate-400 dark:text-slate-500 gap-1.5 p-3">
      <Backpack className="w-6 h-6 stroke-[1.6]" />
      {fallbackLabel && (
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate max-w-full">
          {fallbackLabel}
        </span>
      )}
    </div>
  );
};
