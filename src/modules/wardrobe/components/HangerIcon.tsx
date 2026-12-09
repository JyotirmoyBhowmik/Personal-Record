import React from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

/**
 * Custom Lucide-compatible Hanger icon for the Wardrobe module
 * (lucide-react 0.546.0 does not ship a Hanger glyph).
 */
export const HangerIcon: LucideIcon = React.forwardRef<SVGSVGElement, LucideProps>(
  ({ color = 'currentColor', size = 24, strokeWidth = 2, className, ...props }, ref) => (
    <svg
      ref={ref}
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      <path d="M12 7a2 2 0 1 0-2-2" />
      <path d="M12 7v2.5" />
      <path d="M12 9.5 3.6 15.2A1.5 1.5 0 0 0 4.45 18h15.1a1.5 1.5 0 0 0 .85-2.8L12 9.5Z" />
    </svg>
  ),
);

HangerIcon.displayName = 'HangerIcon';
