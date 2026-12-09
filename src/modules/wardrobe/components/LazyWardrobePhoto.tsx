import React, { useEffect, useRef, useState } from 'react';
import { db } from '../../../lib/db';
import { cn } from '../../../lib/utils';
import { HangerIcon } from './HangerIcon';

interface LazyWardrobePhotoProps {
  photoId?: string;
  alt: string;
  colorHex?: string;
  colorName?: string;
  category?: string;
  className?: string;
  imgClassName?: string;
  eager?: boolean;
}

/**
 * Lazy-loaded IndexedDB Blob image component.
 * Uses IntersectionObserver to avoid reading Blobs offscreen and manages
 * URL.createObjectURL / URL.revokeObjectURL strictly to keep memory low.
 * Always renders a clean editorial fallback when no photo is present or on error.
 */
export const LazyWardrobePhoto: React.FC<LazyWardrobePhotoProps> = ({
  photoId,
  alt,
  colorHex = '#64748B',
  colorName,
  category,
  className,
  imgClassName,
  eager = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(eager);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (eager || inView) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [eager, inView]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoadFailed(false);

    if (!photoId || !inView) {
      setObjectUrl(null);
      return;
    }

    void db.wardrobePhotos.get(photoId).then((rec) => {
      if (!active) return;
      if (rec?.blob) {
        createdUrl = URL.createObjectURL(rec.blob);
        setObjectUrl(createdUrl);
      } else {
        setObjectUrl(null);
      }
    });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [photoId, inView]);

  const showFallback = !photoId || !objectUrl || loadFailed;

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative overflow-hidden bg-muted/60 select-none',
        className,
      )}
    >
      {!showFallback ? (
        <img
          src={objectUrl}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setLoadFailed(true)}
          className={cn('h-full w-full object-cover', imgClassName)}
        />
      ) : (
        <div
          className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center"
          style={{
            background: `linear-gradient(155deg, ${colorHex}26 0%, ${colorHex}0d 60%, transparent 100%)`,
          }}
        >
          <span
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border/80 bg-card/90 text-foreground"
            aria-hidden="true"
          >
            <HangerIcon className="h-5 w-5" />
          </span>
          {(category || colorName) && (
            <span className="text-[11px] font-medium text-muted-foreground truncate max-w-full">
              {[colorName, category].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
