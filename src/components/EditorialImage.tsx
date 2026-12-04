import React, { useState } from 'react';
import { safeHref } from '../lib/formatters.ts';

interface EditorialImageProps {
  src: string | null;
  alt: string;
  sourceName: string;
  aspectClass?: string;
  monochrome?: boolean;
  className?: string;
}

export const EditorialImage: React.FC<EditorialImageProps> = ({
  src,
  alt,
  sourceName,
  aspectClass = 'aspect-[16/10]',
  monochrome = true,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const validSrc = src ? safeHref(src) : '#';
  const showImage = Boolean(src) && validSrc !== '#' && !failed;

  if (!showImage) {
    return (
      <div
        className={`${aspectClass} w-full bg-[#EFECE1] border border-[#141413]/10 flex flex-col items-center justify-center px-6 text-center select-none ${className}`}
        aria-label={alt}
      >
        <div className="w-8 h-px bg-[#141413]/25 mb-3" />
        <span className="font-serif text-sm italic text-[#62605A] tracking-wide">
          {sourceName}
        </span>
        <span className="mt-1 text-[11px] text-[#8B8880] tracking-wider uppercase">
          Editorial Dispatch
        </span>
        <div className="w-8 h-px bg-[#141413]/25 mt-3" />
      </div>
    );
  }

  return (
    <div
      className={`${aspectClass} w-full overflow-hidden bg-[#ECE9DE] border border-[#141413]/8 ${className}`}
    >
      <img
        src={validSrc}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`w-full h-full object-cover ${
          monochrome ? 'editorial-photo' : 'transition-transform duration-500 group-hover:scale-[1.02]'
        }`}
      />
    </div>
  );
};
