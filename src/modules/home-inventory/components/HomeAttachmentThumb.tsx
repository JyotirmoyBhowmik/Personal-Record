import React, { useEffect, useState } from 'react';
import { FileText, Image as ImageIcon } from 'lucide-react';
import type { HomeAttachment } from '../types';

export function useHomeBlobUrl(blob?: Blob | null): string | null {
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

interface HomeAttachmentThumbProps {
  attachment?: HomeAttachment;
  alt: string;
  className?: string;
  fallbackIcon?: React.ReactNode;
}

export const HomeAttachmentThumb: React.FC<HomeAttachmentThumbProps> = ({
  attachment,
  alt,
  className = 'w-full h-full object-cover',
  fallbackIcon,
}) => {
  const isPdf = attachment?.mimeType === 'application/pdf';
  const url = useHomeBlobUrl(isPdf ? null : attachment?.blob);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
  }, [attachment?.id]);

  if (isPdf) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 p-3 text-center">
        <FileText className="w-7 h-7 text-teal-600 dark:text-teal-400 mb-1" aria-hidden="true" />
        <span className="text-[11px] font-medium truncate max-w-full">
          {attachment?.fileName ?? 'PDF'}
        </span>
      </div>
    );
  }

  if (!url || errored) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500">
        {fallbackIcon ?? <ImageIcon className="w-7 h-7 opacity-60" aria-hidden="true" />}
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setErrored(true)}
      className={className}
    />
  );
};
