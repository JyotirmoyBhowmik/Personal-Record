import type { RelocationTemplateRecord } from './relocation-engine';
import { RELOCATION_TEMPLATES_P0_P2 } from './relocation-templates-p0-p2';
import { RELOCATION_TEMPLATES_P3_P4 } from './relocation-templates-p3-p4';
import { RELOCATION_TEMPLATES_P5_P6 } from './relocation-templates-p5-p6';
import { RELOCATION_TEMPLATES_P7_P8 } from './relocation-templates-p7-p8';

/**
 * Full authored India Relocation Template Library (156 tasks across Phases 0–8).
 */
export const FULL_RELOCATION_TEMPLATE_LIBRARY: RelocationTemplateRecord[] = [
  ...RELOCATION_TEMPLATES_P0_P2,
  ...RELOCATION_TEMPLATES_P3_P4,
  ...RELOCATION_TEMPLATES_P5_P6,
  ...RELOCATION_TEMPLATES_P7_P8,
];
