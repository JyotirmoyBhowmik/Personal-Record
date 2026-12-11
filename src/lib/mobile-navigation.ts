import {
  TARGET_GROUPS_BY_ID,
  findRegistryEntryByRouteOrId,
  type TargetGroupDefinition,
} from '../core/registry';

export type AdaptiveSection = 'home' | 'personal' | 'professional' | 'admin';

export interface AdaptiveMobileNavTab {
  id: 'home' | 'personal' | 'professional' | 'add' | 'modules';
  label: string;
  sublabel?: string;
  href?: string;
  action?: 'add' | 'modules';
  active: boolean;
  ariaLabel: string;
}

export interface AdaptiveMobileNavModel {
  activeSection: AdaptiveSection;
  drawerDefaultSection: 'personal' | 'professional';
  personalRoute: string;
  professionalRoute: string;
  activeGroup: TargetGroupDefinition | null;
  contextualQuickAdd?: {
    label: string;
    route: string;
    moduleTitle: string;
  };
  tabs: AdaptiveMobileNavTab[];
}

function getGroupFromPathname(pathname: string): TargetGroupDefinition | null {
  const clean = pathname.split('?')[0].replace(/\/+$/, '') || '/';
  const match = clean.match(/^\/(?:personal|professional)\/([^/]+)/);
  if (!match) return null;
  const slug = match[1];
  const groups = Object.values(TARGET_GROUPS_BY_ID);
  return groups.find((g) => g.slug === slug) ?? null;
}

function shortGroupLabel(group: TargetGroupDefinition): string {
  switch (group.id) {
    case 'money':
      return 'Money';
    case 'home-things':
      return 'Home';
    case 'kitchen-food':
      return 'Kitchen';
    case 'vault-health':
      return 'Vault';
    case 'plan-learn':
      return 'Plan';
    case 'network-security':
      return 'Net & Sec';
    case 'cloud-platform':
      return 'Cloud';
    case 'productivity-knowledge':
      return 'Knowledge';
    case 'business':
      return 'Business';
    default:
      return group.title;
  }
}

/**
 * Computes the adaptive mobile bottom navigation model tailored to the active
 * Personal or Professional group, preserving >=44px touch targets and 1-tap switching.
 */
export function getAdaptiveMobileNavModel(pathname: string): AdaptiveMobileNavModel {
  const cleanPath = pathname.split('?')[0].replace(/\/+$/, '') || '/';
  const activeModule = findRegistryEntryByRouteOrId(cleanPath);
  const activeGroup = activeModule
    ? TARGET_GROUPS_BY_ID[activeModule.group]
    : getGroupFromPathname(cleanPath);

  let activeSection: AdaptiveSection = 'home';
  if (cleanPath === '/admin' || cleanPath.startsWith('/admin/')) {
    activeSection = 'admin';
  } else if (cleanPath.startsWith('/professional')) {
    activeSection = 'professional';
  } else if (cleanPath.startsWith('/personal')) {
    activeSection = 'personal';
  }

  const personalRoute =
    activeSection === 'personal' && activeGroup
      ? activeGroup.route
      : TARGET_GROUPS_BY_ID.money.route;

  const professionalRoute =
    activeSection === 'professional' && activeGroup
      ? activeGroup.route
      : TARGET_GROUPS_BY_ID['network-security'].route;

  const personalLabel =
    activeSection === 'personal' && activeGroup ? shortGroupLabel(activeGroup) : 'Personal';

  const professionalLabel =
    activeSection === 'professional' && activeGroup ? shortGroupLabel(activeGroup) : 'Pro';

  const contextualQuickAdd = activeModule?.quickAdd
    ? {
        label: activeModule.quickAdd.label,
        route: activeModule.quickAdd.route,
        moduleTitle: activeModule.title,
      }
    : undefined;

  const tabs: AdaptiveMobileNavTab[] = [
    {
      id: 'home',
      label: 'Home',
      href: '/',
      active: cleanPath === '/',
      ariaLabel: 'Go to Home Dashboard',
    },
    {
      id: 'personal',
      label: personalLabel,
      href: personalRoute,
      active: activeSection === 'personal',
      ariaLabel:
        activeSection === 'personal' && activeGroup
          ? `Current Personal group: ${activeGroup.title}`
          : 'Switch to Personal modules',
    },
    {
      id: 'add',
      label: 'Add',
      action: 'add',
      active: false,
      ariaLabel: contextualQuickAdd
        ? `Quick add (${contextualQuickAdd.label})`
        : 'Open Quick Add sheet',
    },
    {
      id: 'professional',
      label: professionalLabel,
      href: professionalRoute,
      active: activeSection === 'professional',
      ariaLabel:
        activeSection === 'professional' && activeGroup
          ? `Current Professional group: ${activeGroup.title}`
          : 'Switch to Professional modules',
    },
    {
      id: 'modules',
      label: 'Modules',
      action: 'modules',
      active: activeSection === 'admin',
      ariaLabel: 'Browse all Personal and Professional modules',
    },
  ];

  return {
    activeSection,
    drawerDefaultSection: activeSection === 'professional' ? 'professional' : 'personal',
    personalRoute,
    professionalRoute,
    activeGroup: activeGroup ?? null,
    contextualQuickAdd,
    tabs,
  };
}
