import {
  IndianRupee,
  CalendarClock,
  TrendingUp,
  CreditCard,
  Repeat,
  Users,
  Wrench,
  Gauge,
  Lock,
  UtensilsCrossed,
  Languages,
  MailCheck,
  ShieldAlert,
  GlobeLock,
  GitBranch,
  Fish,
  KeyRound,
  CloudCog,
  BookOpenCheck,
  DatabaseBackup,
  Server,
  TerminalSquare,
  ListChecks,
  GraduationCap,
  FileSpreadsheet,
  CalendarCheck2,
  PackageSearch,
  type LucideIcon,
} from 'lucide-react';

export type TopSection = 'personal' | 'professional';

export interface ModuleDefinition {
  id: string;
  section: TopSection;
  category: string;
  title: string;
  shortDesc: string;
  route: string;
  icon: LucideIcon;
  sensitive?: boolean;
  offlineCapable: boolean;
  aiPowered?: boolean;
  help: {
    summary: string;
    tips: string[];
  };
}

export const MODULES: ModuleDefinition[] = [
  // ================= SECTION A: PERSONAL =================
  // Personal finance (India only)
  {
    id: 'tax-tds',
    section: 'personal',
    category: 'Personal Finance',
    title: 'Tax & TDS Helper',
    shortDesc: 'India Old vs New regime comparison, salary structure, 80C/80D/HRA & monthly TDS.',
    route: '/personal/tax-tds',
    icon: IndianRupee,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Compare Indian income tax liability under the New Regime (FY 2025-26/2026-27 slabs with ₹75,000 standard deduction and Section 87A rebate up to ₹12L) against the Old Regime with Chapter VI-A deductions.',
      tips: [
        'Enter annual salary components (Basic, HRA, Special Allowance, Bonus) and rent paid to compute HRA exemption automatically.',
        'Include 80C (EPF/PPF/ELSS up to ₹1.5L), 80D health insurance, 80CCD(1B) NPS, and Section 24(b) home loan interest.',
        'Export your scenario as JSON to archive tax projections across financial years.',
      ],
    },
  },
  {
    id: 'fd-sip-ladder',
    section: 'personal',
    category: 'Personal Finance',
    title: 'FD & SIP Ladder Planner',
    shortDesc: 'Plan Fixed Deposit maturities and monthly SIP rungs with renewal reminders.',
    route: '/personal/fd-sip-ladder',
    icon: CalendarClock,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Track Indian bank Fixed Deposits (quarterly compounding) and Equity/Debt SIP ladders in one chronological maturity timeline.',
      tips: [
        'Add FDs with start date, tenure in months, and interest rate to see exact maturity value and upcoming renewal dates.',
        'Switch to SIP entries to project corpus at expected XIRR/CAGR with optional annual step-up.',
      ],
    },
  },
  {
    id: 'portfolio-tracker',
    section: 'personal',
    category: 'Personal Finance',
    title: 'Mutual Fund & Portfolio Tracker',
    shortDesc: 'Holdings, unrealized gains, CAGR estimates, and asset rebalancing alerts.',
    route: '/personal/portfolio-tracker',
    icon: TrendingUp,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Monitor Indian mutual funds, ETFs, stocks, EPF/PPF, and gold allocations against your target asset mix.',
      tips: [
        'Set target percentages for Equity, Debt, Gold, and International assets to automatically flag drift beyond 5%.',
        'Update current NAV or market value to view absolute gain, annualized return, and exact buy/sell rupee amounts to rebalance.',
      ],
    },
  },
  {
    id: 'card-optimizer',
    section: 'personal',
    category: 'Personal Finance',
    title: 'Credit Card Rewards & Bill Optimizer',
    shortDesc: 'Billing due dates, reward point values, and best-card picker by spend category.',
    route: '/personal/card-optimizer',
    icon: CreditCard,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Avoid late fees and maximize effective return rate across Indian credit cards (HDFC, Axis, Amex, ICICI, SBI, etc.).',
      tips: [
        'Enter each card statement day, due day, point rupee value, and category earn rates (Dining, Travel, Utility, UPI, Online).',
        'Use the Spend Optimizer selector to immediately see which card yields the highest rupee value for a purchase.',
      ],
    },
  },
  {
    id: 'subscriptions',
    section: 'personal',
    category: 'Personal Finance',
    title: 'Subscription & Bill Tracker',
    shortDesc: 'Track renewals, UPI AutoPay mandates, cancel candidates, plus SMS/email parser.',
    route: '/personal/subscriptions',
    icon: Repeat,
    offlineCapable: true,
    help: {
      summary: 'Keep every recurring OTT, SaaS, broadband, and UPI AutoPay debit visible with monthly and annual burn totals.',
      tips: [
        'Paste a bank SMS or billing email (e.g., "Rs. 649 debited via UPI AutoPay for Netflix") to extract merchant, amount, and cycle automatically.',
        'Flag rarely used services as "Cancel Candidate" to quantify annual savings.',
      ],
    },
  },
  {
    id: 'expense-splitter',
    section: 'personal',
    category: 'Personal Finance',
    title: 'Expense Splitter',
    shortDesc: 'Split household and trip bills offline with INR default and minimal settlements.',
    route: '/personal/expense-splitter',
    icon: Users,
    offlineCapable: true,
    help: {
      summary: 'Record group expenses across trips or flatmates in INR or foreign currencies with automatic exchange conversion and minimum-transfer settlement.',
      tips: [
        'Create a group (e.g., Goa Trip or Household), add participants, and log expenses with equal or custom splits.',
        'Review the Settlement Plan to clear all balances in the fewest possible UPI transfers.',
      ],
    },
  },
  // Home & Family
  {
    id: 'home-maintenance',
    section: 'personal',
    category: 'Home & Family',
    title: 'Home Maintenance Log',
    shortDesc: 'Appliances, warranties, AMC service dates, vendors, and recurring reminders.',
    route: '/personal/home-maintenance',
    icon: Wrench,
    offlineCapable: true,
    help: {
      summary: 'Track RO water purifiers, ACs, invertors, geysers, and vehicles with warranty end dates, service intervals, and trusted vendor contacts.',
      tips: [
        'Click "Mark Serviced Today" on any appliance to automatically schedule the next service date based on its interval.',
        'Filter by overdue or expiring warranties to plan AMC renewals early.',
      ],
    },
  },
  {
    id: 'utility-meters',
    section: 'personal',
    category: 'Home & Family',
    title: 'Utility Meter & Bill Tracker',
    shortDesc: 'Electricity, water, and PNG readings with consumption charts and spike detection.',
    route: '/personal/utility-meters',
    icon: Gauge,
    offlineCapable: true,
    help: {
      summary: 'Log periodic utility meter readings and bill amounts to spot abnormal usage spikes (>25% above trailing average).',
      tips: [
        'Enter cumulative meter readings (kWh, kL, or SCM) and the tool automatically computes delta units and ₹ per unit.',
        'Use the meter filter to inspect electricity, water, piped gas, or solar export trends independently.',
      ],
    },
  },
  {
    id: 'document-vault',
    section: 'personal',
    category: 'Home & Family',
    title: 'Document Vault',
    shortDesc: 'AES-256-GCM locally encrypted vault for passports, policies, and warranties.',
    route: '/personal/document-vault',
    icon: Lock,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Store sensitive document numbers, policy details, and renewal notes encrypted directly in your browser using Web Crypto AES-256-GCM with a PBKDF2-derived key.',
      tips: [
        'Your vault passphrase never leaves the browser and is never stored on disk; remember it carefully.',
        'Expiry dates stay visible on the timeline so you get renewal alerts without exposing encrypted document details.',
      ],
    },
  },
  {
    id: 'meal-planner',
    section: 'personal',
    category: 'Home & Family',
    title: 'Meal Planner & Grocery List',
    shortDesc: 'Weekly breakfast/lunch/dinner grid that generates a categorized grocery list.',
    route: '/personal/meal-planner',
    icon: UtensilsCrossed,
    offlineCapable: true,
    help: {
      summary: 'Plan meals for Monday through Sunday and automatically aggregate required ingredients into a checkable grocery list grouped by aisle.',
      tips: [
        'Add custom recipes with comma-separated ingredients or pick from the built-in Indian home meal templates.',
        'Check off pantry items you already have before heading to the store or ordering online.',
      ],
    },
  },
  // Learning & AI (Personal)
  {
    id: 'language-companion',
    section: 'personal',
    category: 'Learning & AI',
    title: 'Language Companion',
    shortDesc: 'Hindi and Bengali daily phrases, pronunciation guide, and AI dialogue practice.',
    route: '/personal/language-companion',
    icon: Languages,
    offlineCapable: true,
    aiPowered: true,
    help: {
      summary: 'Build fluency in Hindi or Bengali using curated everyday phrases with Devanagari/Bengali script, phonetic transliteration, and interactive Gemini conversation practice.',
      tips: [
        'Switch between Hindi (हिन्दी) and Bengali (বাংলা) at any time; offline phrasebooks always remain accessible.',
        'Use Conversation Practice to chat in real-life scenarios and receive gentle grammar corrections.',
      ],
    },
  },
  {
    id: 'inbox-triage',
    section: 'personal',
    category: 'Learning & AI',
    title: 'Smart Inbox Triage',
    shortDesc: 'Paste an email thread to extract key decisions, actions, and a tailored reply.',
    route: '/personal/inbox-triage',
    icon: MailCheck,
    offlineCapable: false,
    aiPowered: true,
    help: {
      summary: 'Condense long email chains into a crisp executive summary, action list, urgency rating, and ready-to-send reply matching your chosen tone.',
      tips: [
        'Select Direct, Diplomatic, Executive Brief, or Friendly tone before generating the draft.',
        'Works with Gemini when configured on the server, and falls back to structured local extraction offline.',
      ],
    },
  },

  // ================= SECTION B: PROFESSIONAL =================
  // Network & Security
  {
    id: 'firewall-reviewer',
    section: 'professional',
    category: 'Network & Security',
    title: 'Firewall Rule Reviewer',
    shortDesc: 'Audit Palo Alto, Fortinet, Azure NSG & AWS SG exports for risk & shadowed rules.',
    route: '/professional/firewall-reviewer',
    icon: ShieldAlert,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Parse firewall exports 100% locally in the browser to flag overly permissive rules (Any/0.0.0.0/0 on admin ports), shadowed rules, and unused/disabled entries.',
      tips: [
        'Upload or paste Palo Alto CSV/XML, FortiGate CLI config, Azure NSG JSON, or AWS Security Group JSON.',
        'Every finding includes a plain-language explanation and remediation guidance ready for audit tickets.',
      ],
    },
  },
  {
    id: 'cert-domain-tracker',
    section: 'professional',
    category: 'Network & Security',
    title: 'Certificate & Domain Tracker',
    shortDesc: 'Live SSL/TLS & DNS checks with expiry alerts via Email, WhatsApp, or Telegram.',
    route: '/professional/cert-domain-tracker',
    icon: GlobeLock,
    offlineCapable: false,
    help: {
      summary: 'Monitor TLS certificate validity, issuer, SANs, domain renewal dates, and DNS records (A, AAAA, MX, TXT/DMARC) via the serverless inspector.',
      tips: [
        'Click "Check Live" on any domain to run a real TLS handshake and DNS lookup (private IP ranges are blocked for safety).',
        'Trigger expiry alerts via Telegram Bot webhook, WhatsApp click-to-chat, or Email.',
      ],
    },
  },
  {
    id: 'network-change-planner',
    section: 'professional',
    category: 'Network & Security',
    title: 'Network Change Planner',
    shortDesc: 'MOP checklists, pre-checks, rollback steps & post-change validation report.',
    route: '/professional/network-change-planner',
    icon: GitBranch,
    offlineCapable: true,
    help: {
      summary: 'Structure CAB-ready Method of Procedure (MOP) documents for firewall cutovers, BGP migrations, or core switch upgrades.',
      tips: [
        'Track pre-change baselines, step-by-step execution checks, trigger criteria for rollback, and post-change validation sign-off.',
        'Export the completed report directly to Markdown or print cleanly to PDF.',
      ],
    },
  },
  {
    id: 'phishing-checker',
    section: 'professional',
    category: 'Network & Security',
    title: 'Phishing & Link Checker',
    shortDesc: 'Inspect suspicious URLs, redirect chains, email headers & risk verdicts.',
    route: '/professional/phishing-checker',
    icon: Fish,
    offlineCapable: false,
    help: {
      summary: 'Evaluate suspicious links and pasted email headers for redirect hops, punycode/lookalike domains, missing SPF/DKIM/DMARC, and credential-harvesting lures.',
      tips: [
        'URL inspection runs server-side with strict private-IP blocking so your browser never directly touches a suspicious destination.',
        'Paste raw email headers or body text for instant authentication and urgency heuristic scoring.',
      ],
    },
  },
  {
    id: 'secrets-scanner',
    section: 'professional',
    category: 'Network & Security',
    title: 'Secrets & Credential Scanner',
    shortDesc: 'In-browser regex + Shannon entropy scanner for leaked keys, tokens & passwords.',
    route: '/professional/secrets-scanner',
    icon: KeyRound,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Scan pasted configs, `.env` files, Terraform plans, or uploaded source files entirely inside your browser—zero bytes leave your machine.',
      tips: [
        'Detects AWS keys, GCP API keys, GitHub/GitLab PATs, Stripe keys, Slack tokens, private keys, JWTs, DB connection strings, and high-entropy assignments.',
        'Redacts matched secret previews by default so you can safely share findings in tickets.',
      ],
    },
  },
  // Cloud & Platform Engineering
  {
    id: 'iac-drift-cost',
    section: 'professional',
    category: 'Cloud & Platform',
    title: 'IaC Drift & Cost Guard',
    shortDesc: 'Compare Terraform/Bicep definitions against live-state exports for drift & waste.',
    route: '/professional/iac-drift-cost',
    icon: CloudCog,
    offlineCapable: true,
    help: {
      summary: 'Diff declared Terraform/Bicep infrastructure against live cloud state JSON to catch manual console drift and idle/oversized resources.',
      tips: [
        'Load the built-in sample to see how SKU drift, unattached managed disks, public IPs, and oversized NAT gateways are flagged with INR/USD monthly savings.',
        'Export drift findings as JSON or Markdown for sprint remediation.',
      ],
    },
  },
  {
    id: 'runbook-assistant',
    section: 'professional',
    category: 'Cloud & Platform',
    title: 'Runbook Assistant',
    shortDesc: 'Convert incident notes into structured runbooks & PIRs searchable by symptom.',
    route: '/professional/runbook-assistant',
    icon: BookOpenCheck,
    offlineCapable: true,
    aiPowered: true,
    help: {
      summary: 'Build a personal library of operational runbooks and post-incident reviews (PIRs) indexed by symptom, alert name, and error code.',
      tips: [
        'Paste raw incident chat logs or bridge notes to synthesize a structured Runbook or Blameless PIR via Gemini.',
        'Search across saved runbooks by symptom keywords during on-call triage.',
      ],
    },
  },
  {
    id: 'dr-readiness',
    section: 'professional',
    category: 'Cloud & Platform',
    title: 'DR Readiness Dashboard',
    shortDesc: 'Application RTO/RPO targets vs actuals, failover test history & backup health.',
    route: '/professional/dr-readiness',
    icon: DatabaseBackup,
    offlineCapable: true,
    help: {
      summary: 'Track Tier-0/1/2 workloads against Recovery Time Objective (RTO), Recovery Point Objective (RPO), backup verification, and failover drill freshness.',
      tips: [
        'Applications with failover tests older than 180 days or actual RTO exceeding target are flagged automatically.',
        'Export an audit-ready CSV or JSON summary for quarterly resilience reviews.',
      ],
    },
  },
  {
    id: 'homelab-dashboard',
    section: 'professional',
    category: 'Cloud & Platform',
    title: 'Homelab Dashboard',
    shortDesc: 'Track Proxmox/Linux nodes, Docker containers, DNS/Pi-hole & WireGuard VPN uptime.',
    route: '/professional/homelab-dashboard',
    icon: Server,
    offlineCapable: true,
    help: {
      summary: 'Maintain an operational register of homelab servers, self-hosted containers, internal DNS resolvers, and WireGuard peers with uptime logs.',
      tips: [
        'Record quick health checks or status transitions to build a 30-day availability history chart per service.',
        'Keep static IPs, VLAN IDs, ports, and SSH notes organized locally.',
      ],
    },
  },
  {
    id: 'config-log-analyzer',
    section: 'professional',
    category: 'Cloud & Platform',
    title: 'Config & Log Analyzer',
    shortDesc: 'Summarize Cisco, Palo Alto, Linux & app logs with likely root causes & next steps.',
    route: '/professional/config-log-analyzer',
    icon: TerminalSquare,
    offlineCapable: true,
    aiPowered: true,
    help: {
      summary: 'Parse syslog bursts, BGP flaps, OSPF drops, firewall denies, or stack traces locally to group recurring signatures and optionally diagnose with Gemini.',
      tips: [
        'Automatically extracts severity counts (Emergency/Critical/Error/Warning), top IPs, and interface/daemon signatures.',
        'Click "AI Root Cause Analysis" for deeper correlation and CLI verification commands.',
      ],
    },
  },
  // AI & Productivity (Professional)
  {
    id: 'meeting-actions',
    section: 'professional',
    category: 'AI & Productivity',
    title: 'Meeting-to-Action Converter',
    shortDesc: 'Turn raw meeting notes into owners, deadlines, risks, and a follow-up email draft.',
    route: '/professional/meeting-actions',
    icon: ListChecks,
    offlineCapable: true,
    aiPowered: true,
    help: {
      summary: 'Transform messy architecture review or CAB meeting notes into clear action items with assigned owners, due dates, and a ready-to-send recap email.',
      tips: [
        'Save processed meeting records locally to track task completion across recurring syncs.',
        'Copy the generated Markdown minutes or follow-up email with one click.',
      ],
    },
  },
  {
    id: 'cert-prep',
    section: 'professional',
    category: 'AI & Productivity',
    title: 'Certification Prep Companion',
    shortDesc: 'Quizzes and flashcards for CCNP, AZ-305 & CISSP from your own study notes/PDFs.',
    route: '/professional/cert-prep',
    icon: GraduationCap,
    offlineCapable: true,
    aiPowered: true,
    help: {
      summary: 'Study for CCNP ENCOR, Microsoft AZ-305, and CISSP using interactive flashcards and timed multiple-choice quizzes generated from your own notes or uploaded PDFs.',
      tips: [
        'Includes starter exam banks for CCNP, AZ-305, and CISSP out of the box.',
        'Upload a PDF or paste chapter notes to generate custom scenario questions via Gemini.',
      ],
    },
  },
  // Small Business
  {
    id: 'gst-invoice',
    section: 'professional',
    category: 'Small Business',
    title: 'GST Invoice & Quotation',
    shortDesc: 'India GST-compliant invoices (CGST/SGST/IGST, HSN/SAC), PDF export & payment log.',
    route: '/professional/gst-invoice',
    icon: FileSpreadsheet,
    sensitive: true,
    offlineCapable: true,
    help: {
      summary: 'Create Indian GST-compliant Tax Invoices and Quotations with automatic intra-state (CGST+SGST) vs inter-state (IGST) calculation and HSN/SAC line items.',
      tips: [
        'Set supplier and client state codes to automatically toggle CGST+SGST vs IGST tax columns.',
        'Use "Print / Save PDF" for a clean print-formatted tax invoice and track payment status.',
      ],
    },
  },
  {
    id: 'appointment-booking',
    section: 'professional',
    category: 'Small Business',
    title: 'Appointment Booking',
    shortDesc: 'Manage consulting slots, client bookings, confirmations & follow-up reminders.',
    route: '/professional/appointment-booking',
    icon: CalendarCheck2,
    offlineCapable: true,
    help: {
      summary: 'Configure weekly availability windows and consulting session types, preview your client booking page, and manage confirmed appointments.',
      tips: [
        'Toggle "Client Preview Mode" to test booking a slot just like a prospective consulting client.',
        'Send WhatsApp or Email confirmation reminders directly from any booked slot.',
      ],
    },
  },
  {
    id: 'inventory-tracker',
    section: 'professional',
    category: 'Small Business',
    title: 'Inventory & Stock Tracker',
    shortDesc: 'SKU & barcode scanner, stock movements, low-stock alerts & basic sales reports.',
    route: '/professional/inventory-tracker',
    icon: PackageSearch,
    offlineCapable: true,
    help: {
      summary: 'Track product stock levels, purchase/sale prices in INR, barcode lookup (camera BarcodeDetector when supported + manual scan entry), and low-stock reorder thresholds.',
      tips: [
        'Log quick Sale or Restock movements to update inventory counts and populate the sales revenue report.',
        'Use the Low Stock filter to generate a restock list immediately.',
      ],
    },
  },
];

export const MODULE_BY_ID: Record<string, ModuleDefinition> = Object.fromEntries(
  MODULES.map((m) => [m.id, m]),
);

export const PERSONAL_CATEGORIES = ['Personal Finance', 'Home & Family', 'Learning & AI'] as const;
export const PROFESSIONAL_CATEGORIES = [
  'Network & Security',
  'Cloud & Platform',
  'AI & Productivity',
  'Small Business',
] as const;
