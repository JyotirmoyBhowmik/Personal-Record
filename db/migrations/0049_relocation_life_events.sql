-- 0049_relocation_life_events.sql
-- Adds Life Events -> Relocation tables (India-only, Level-2 sensitive):
--   1. relocation_plans
--   2. relocation_templates (versioned reference library + 25 starter templates across phases 0..8)
--   3. relocation_tasks (with dependencies, beginner-mode copied guidance, and override tracking)
--   4. relocation_costs (budget vs actuals + employer reimbursement tracking)
-- Includes tsvector full-text search columns and GIN indexes. Idempotent and safe to run twice.

create table if not exists relocation_plans (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  status text not null default 'planning'
    check (status in ('planning', 'in_progress', 'done', 'archived')),
  origin_city text not null default '',
  origin_state text not null default '',
  dest_city text not null default '',
  dest_state text not null default '',
  scenario jsonb not null default '{}'::jsonb,
  decision_on date,
  notice_given_on date,
  last_working_day date,
  relieving_date date,
  move_out_date date,
  move_in_date date,
  joining_date date,
  budget_total numeric(14,2) not null default 0,
  notes text not null default '',
  tags text[] not null default '{}',
  meta jsonb not null default '{}'::jsonb,
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(origin_city, '') || ' ' || coalesce(origin_state, '') || ' ' || coalesce(dest_city, '') || ' ' || coalesce(dest_state, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(notes, '')), 'C')
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists relocation_plans_status_idx on relocation_plans (status) where archived_at is null;
create index if not exists relocation_plans_joining_idx on relocation_plans (joining_date) where archived_at is null;
create index if not exists relocation_plans_search_idx on relocation_plans using gin (search_vector);

create table if not exists relocation_templates (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  phase integer not null check (phase >= 0 and phase <= 8),
  title text not null,
  why text not null default '',
  how_steps jsonb not null default '[]'::jsonb,
  docs_needed jsonb not null default '[]'::jsonb,
  mistakes jsonb not null default '[]'::jsonb,
  skip_consequence text not null default '',
  ask_hr_script text not null default '',
  official_link text,
  link_verified boolean not null default false,
  owner_default text not null default 'me'
    check (owner_default in ('me', 'family', 'hr', 'landlord', 'mover', 'other')),
  due_anchor text,
  due_offset_days integer not null default 0,
  depends_on_keys text[] not null default '{}',
  applies_if jsonb not null default '{}'::jsonb,
  est_time text not null default '',
  est_cost_range text not null default '',
  risk_level text not null default 'medium'
    check (risk_level in ('low', 'medium', 'high')),
  linked_module text,
  source text not null default '',
  version integer not null default 1,
  last_verified date not null default current_date,
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(key, '') || ' ' || coalesce(why, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(ask_hr_script, '') || ' ' || coalesce(source, '')), 'C')
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists relocation_templates_phase_idx on relocation_templates (phase, key) where archived_at is null;
create index if not exists relocation_templates_search_idx on relocation_templates using gin (search_vector);

create table if not exists relocation_tasks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references relocation_plans(id) on delete cascade,
  template_key text,
  phase integer not null check (phase >= 0 and phase <= 8),
  sort_order integer not null default 0,
  title text not null,
  why text not null default '',
  how_steps jsonb not null default '[]'::jsonb,
  docs_needed jsonb not null default '[]'::jsonb,
  mistakes jsonb not null default '[]'::jsonb,
  skip_consequence text not null default '',
  ask_hr_script text not null default '',
  official_link text,
  link_verified boolean not null default false,
  est_time text not null default '',
  est_cost_range text not null default '',
  risk_level text not null default 'medium'
    check (risk_level in ('low', 'medium', 'high')),
  linked_module text,
  source text not null default '',
  template_version integer not null default 1,
  last_verified date,
  due_anchor text,
  due_offset_days integer not null default 0,
  owner text not null default 'me'
    check (owner in ('me', 'family', 'hr', 'landlord', 'mover', 'other')),
  due_date date,
  status text not null default 'todo'
    check (status in ('todo', 'doing', 'blocked', 'done', 'skipped')),
  blocked_reason text not null default '',
  override_reason text not null default '',
  depends_on uuid[] not null default '{}',
  est_cost numeric(14,2) not null default 0,
  actual_cost numeric(14,2) not null default 0,
  evidence_links jsonb not null default '[]'::jsonb,
  notes text not null default '',
  tags text[] not null default '{}',
  meta jsonb not null default '{}'::jsonb,
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(why, '') || ' ' || coalesce(blocked_reason, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(notes, '') || ' ' || coalesce(ask_hr_script, '')), 'C')
  ) stored,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists relocation_tasks_plan_phase_idx on relocation_tasks (plan_id, phase, sort_order) where archived_at is null;
create index if not exists relocation_tasks_due_status_idx on relocation_tasks (plan_id, status, due_date) where archived_at is null;
create index if not exists relocation_tasks_search_idx on relocation_tasks using gin (search_vector);

create table if not exists relocation_costs (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references relocation_plans(id) on delete cascade,
  category text not null default 'other',
  item text not null,
  estimate numeric(14,2) not null default 0,
  actual numeric(14,2) not null default 0,
  paid_on date,
  who_pays text not null default 'self'
    check (who_pays in ('self', 'employer', 'shared')),
  reimbursable boolean not null default false,
  claim_status text not null default 'not_applicable'
    check (claim_status in ('not_applicable', 'draft', 'submitted', 'approved', 'reimbursed', 'rejected')),
  claim_deadline date,
  reimbursed_on date,
  receipt_ref text not null default '',
  notes text not null default '',
  tags text[] not null default '{}',
  meta jsonb not null default '{}'::jsonb,
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(item, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(category, '') || ' ' || coalesce(who_pays, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(notes, '') || ' ' || coalesce(receipt_ref, '')), 'C')
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists relocation_costs_plan_idx on relocation_costs (plan_id, category) where archived_at is null;
create index if not exists relocation_costs_claim_idx on relocation_costs (plan_id, claim_status, claim_deadline) where archived_at is null;
create index if not exists relocation_costs_search_idx on relocation_costs using gin (search_vector);

-- Seed 25 versioned reference templates spanning every phase (0..8) idempotently
insert into relocation_templates (
  key, phase, title, why, how_steps, docs_needed, mistakes, skip_consequence,
  ask_hr_script, official_link, link_verified, owner_default, due_anchor,
  due_offset_days, depends_on_keys, applies_if, est_time, est_cost_range,
  risk_level, linked_module, source, version, last_verified
) values
  -- Phase 0
  (
    'p0_policy_offer_clarification', 0,
    'Clarify written relocation policy, caps, and clawback terms',
    'Verbal promises rarely survive payroll processing. Knowing exact caps, GST invoice rules, and clawback duration prevents surprise out-of-pocket bills.',
    '["Request the written relocation policy annexure before signing or accepting transfer.","Confirm whether support is lump sum (taxable as salary) or reimbursement on actuals.","Check maximum caps for packers, travel, brokerage, and temporary stay nights.","Confirm clawback period (commonly 12-24 months) and pro-rata recovery terms."]'::jsonb,
    '["Offer letter or transfer letter (link in Vault)","Written relocation policy PDF (link in Vault)"]'::jsonb,
    '["Assuming lump-sum relocation payout is tax-free.","Missing the claim submission deadline after joining."]'::jsonb,
    'You may lose Rs 30,000 to Rs 1,50,000 in unclaimed or rejected relocation reimbursements.',
    'Hi [HR Name], could you share the written relocation policy annexure—specifically caps for movers, travel, and temporary stay, claim submission deadlines, GST billing requirements, and any clawback terms?',
    null, false, 'me', 'decision_on', 2, '{}'::text[],
    '{"company_relocation_policy":{"in":["lump_sum","actuals"]}}'::jsonb,
    '45 min', '₹0', 'high', 'vault',
    'Standard Indian Corporate HR Relocation Policy Checklist (guidance only)', 1, '2026-03-01'
  ),
  (
    'p0_budget_envelope_and_buffer', 0,
    'Set total INR relocation budget with 15% contingency buffer',
    'Security deposits (often 2-10 months rent depending on Indian city), moving charges, and overlapping rent create a sharp upfront cash crunch even when reimbursed later.',
    '["Estimate security deposit + first month rent + brokerage in destination city.","Add packing/moving, travel, temporary stay, and immediate setup costs.","Separate self-funded costs from employer-reimbursable cash outlay.","Set a 15% buffer and confirm liquidity in your bank account."]'::jsonb,
    '["Current savings & liquidity snapshot (Net Worth module)"]'::jsonb,
    '["Forgetting that old house security deposit often returns 15-45 days after vacating.","Ignoring temporary hotel + food costs during house hunting."]'::jsonb,
    'Cash-flow crunch right when security deposit and movers demand upfront payment.',
    'Hi [HR Name], does the company offer an upfront relocation advance or direct vendor billing for packers and temporary stay so upfront cash outlay is reduced?',
    null, false, 'me', 'decision_on', 5, '{}'::text[],
    '{}'::jsonb,
    '1 hour', '₹0 (planning)', 'high', 'net-worth',
    'Personal-Record Relocation Financial Planning Reference', 1, '2026-03-01'
  ),
  (
    'p0_household_school_elder_alignment', 0,
    'Align family timeline: school academic calendar & elder healthcare needs',
    'Mid-term school transfers and specialist doctor continuity are the hardest logistics to rush and often dictate whether the family moves together or in two waves.',
    '["Check current school TC (Transfer Certificate) lead time and board compatibility (CBSE/ICSE/State).","List recurring prescriptions, specialist doctors, and nearest hospitals in the destination city.","Decide single-wave move vs staggered move (you relocate first, family joins after term ends)."]'::jsonb,
    '["School report cards & fee receipts (Vault)","Active prescriptions & medical summary (Health module)"]'::jsonb,
    '["Assuming destination schools admit mid-year without prior inquiry.","Travelling without 60 days of buffer prescription medicines."]'::jsonb,
    'Disrupted schooling or emergency gaps in chronic-care medications for elders.',
    'Hi [HR Name], my family includes school-going children / dependent elders—can we align my physical reporting date or split relocation travel into two trips?',
    null, false, 'family', 'decision_on', 7, '{}'::text[],
    '{"any":[{"has_children_school":true},{"has_elders":true}]}'::jsonb,
    '2 hours', '₹0', 'high', 'health',
    'Indian Family Relocation Planning Checklist', 1, '2026-03-01'
  ),
  -- Phase 1
  (
    'p1_formal_resignation_or_transfer_notice', 1,
    'Submit formal resignation or internal transfer confirmation in writing',
    'Your formal notice timestamp starts the official notice clock and locks in your Last Working Day (LWD) and buyout eligibility.',
    '["Confirm notice period terms from your employment contract (30/60/90 days).","Send formal email to manager and HR requesting written confirmation of LWD.","Save a copy of the acceptance email in Vault (never only on corporate email)."]'::jsonb,
    '["Employment contract (Vault)","Written LWD confirmation email (Vault)"]'::jsonb,
    '["Keeping LWD confirmation only in corporate inbox that gets revoked on exit day.","Miscounting leave adjustments against notice period."]'::jsonb,
    'Disputed Last Working Day, delayed relieving letter, or unexpected notice recovery deductions.',
    'Hi [HR Name], I am submitting my formal notice effective today. Please confirm my Last Working Day in writing along with the exit checklist and leave encashment / notice-adjustment rules.',
    null, false, 'me', 'notice_given_on', 0, array['p0_budget_envelope_and_buffer'],
    '{"any":[{"employer_change":true},{"legal_entity_change":true}]}'::jsonb,
    '30 min', '₹0', 'high', 'vault',
    'Indian Employment Exit Standard Checklist', 1, '2026-03-01'
  ),
  (
    'p1_knowledge_transfer_and_asset_return', 1,
    'Complete handover docs, clear IT/finance NOC, and return company assets',
    'Missing IT or finance clearance stalls Full & Final (F&F) payout and relieving letters for weeks.',
    '["Publish runbooks/handover notes and get manager sign-off on KT completion.","Back up personal payslips, Form 16s, appraisal letters, and tax proofs (never company IP).","Return laptop, charger, ID badge, and corporate cards; obtain signed asset handover receipt."]'::jsonb,
    '["Last 12 months payslips (Income & Payslips module)","Signed IT/Admin asset return receipt (Vault)"]'::jsonb,
    '["Forgetting to download current-year Form 16 / YTD salary breakup before corporate email closes.","Shipping laptop without courier receipt or signed acknowledgement."]'::jsonb,
    'F&F settlement held back or asset value deducted from final payout.',
    'Hi [HR/IT Team], please confirm the exact return process and clearance sign-off for my laptop, badge, and expenses so my F&F is not delayed.',
    null, false, 'me', 'last_working_day', -5, array['p1_formal_resignation_or_transfer_notice'],
    '{"any":[{"employer_change":true},{"legal_entity_change":true}]}'::jsonb,
    '3 hours', '₹0', 'medium', 'income-payslips',
    'Indian Corporate Exit Clearance Checklist', 1, '2026-03-01'
  ),
  (
    'p1_collect_relieving_and_experience_letters', 1,
    'Obtain relieving letter, experience certificate, and service letter',
    'Background verification (BGV) at the new employer almost always requires a formal relieving letter and service certificate.',
    '["Confirm delivery timeline and personal email address with HR before LWD.","Verify exact dates of joining, LWD, designation, and legal entity name on the letter.","Store PDFs encrypted in Vault and link them here."]'::jsonb,
    '["Relieving letter (Vault)","Experience / Service certificate (Vault)"]'::jsonb,
    '["Spelling errors in name or mismatched LWD dates causing BGV flags later."]'::jsonb,
    'Joining or BGV clearance at the new employer can be delayed or placed on hold.',
    'Hi [HR Name], could you confirm when my relieving and experience letters will be emailed to my personal email address, and verify my joining date and LWD match payroll records?',
    null, false, 'hr', 'relieving_date', 7, array['p1_knowledge_transfer_and_asset_return'],
    '{"any":[{"employer_change":true},{"legal_entity_change":true}]}'::jsonb,
    '30 min', '₹0', 'high', 'vault',
    'Indian Corporate BGV Requirements Reference', 1, '2026-03-01'
  ),
  -- Phase 2
  (
    'p2_old_home_notice_and_deposit_exit', 2,
    'Serve old rental notice, schedule inspection, and agree deposit refund',
    'Most Indian rental agreements require 30-60 days written notice; documented inspection prevents arbitrary painting or repair deductions.',
    '["Review lease lock-in and notice clause; send written notice via email + WhatsApp.","Take timestamped walkthrough photos/video of rooms, appliances, and utility meters.","Agree painting/cleaning deduction in writing and set a written date for security deposit refund.","Obtain society move-out NOC and settle pending maintenance/electricity bills."]'::jsonb,
    '["Existing rent agreement (Vault)","Meter readings & handover acknowledgement (Vault)"]'::jsonb,
    '["Handing over keys before agreeing final deductions in writing.","Forgetting society move-out charges or elevator booking fees."]'::jsonb,
    'Loss of 1 month rent for short notice or prolonged disputes over security deposit refund.',
    'Not HR-owned — send written notice to landlord and society office at least 30-60 days ahead per your lease clause.',
    null, false, 'landlord', 'move_out_date', -45, array['p0_budget_envelope_and_buffer'],
    '{"owns_or_rents_old_home":"rent"}'::jsonb,
    '2 hours', '₹3,000 – ₹15,000', 'high', 'vault',
    'Indian Residential Tenancy Exit Reference', 1, '2026-03-01'
  ),
  (
    'p2_destination_house_hunt_and_agreement', 2,
    'Shortlist destination home, verify ownership, and register rent agreement',
    'A registered or properly stamped rent agreement (plus landlord PAN if annual rent exceeds ₹1,00,000 for HRA) is essential for address proof and tax compliance.',
    '["Shortlist 3-5 localities checking office commute, water supply, power backup, and broadband availability.","Verify landlord ownership proof before paying token.","Confirm notice period, lock-in, annual escalation %, and painting clause in draft agreement.","Execute stamped/e-registered rent agreement and link copy in Vault (store landlord PAN last 4 only here)."]'::jsonb,
    '["Signed rent agreement (Vault)","Police/tenant verification form if mandated locally"]'::jsonb,
    '["Paying full deposit without verifying true owner or checking society bylaws.","Ignoring TDS u/s 194-IB obligations if monthly rent exceeds ₹50,000."]'::jsonb,
    'Rental fraud risk, inability to claim HRA, or delayed address proof updates.',
    'Hi [HR Name], does the company provide a recommended broker list, corporate lease assistance, or employee housing group for [Destination City]?',
    null, false, 'me', 'move_in_date', -21, array['p0_budget_envelope_and_buffer'],
    '{"destination_mode":{"in":["rent","temporary_first"]}}'::jsonb,
    '1–2 weeks (part-time)', '₹2,000 – ₹10,000 + deposit', 'high', 'vault',
    'Indian Tenancy & Income Tax HRA Reference (guidance only)', 1, '2026-03-01'
  ),
  (
    'p2_company_housing_allotment', 2,
    'Confirm company housing allotment, inventory list, and perquisite tax impact',
    'Company-provided accommodation simplifies house hunting but has specific rules around utility bills, furniture handover, and rent-free accommodation perquisite valuation.',
    '["Obtain written quarters allotment letter with exact move-in date and key handover contact.","Inspect provided furniture/appliances and sign joint inventory sheet.","Clarify perquisite tax treatment with payroll/CA (not legal/tax advice)."]'::jsonb,
    '["Allotment letter (Vault)","Signed inventory checklist (Vault)"]'::jsonb,
    '["Not noting pre-existing defects on the handover inventory sheet."]'::jsonb,
    'Unexpected move-in delays or surprise perquisite tax deduction in salary.',
    'Hi [HR/Admin Name], could you confirm my company-housing allotment address, key collection contact, utility billing responsibility, and expected monthly perquisite valuation?',
    null, false, 'hr', 'move_in_date', -14, array['p0_policy_offer_clarification'],
    '{"destination_mode":"company_housing"}'::jsonb,
    '1 hour', '₹0', 'medium', 'vault',
    'Indian Corporate Accommodation Handover Checklist', 1, '2026-03-01'
  ),
  -- Phase 3
  (
    'p3_epf_uan_exit_and_transfer', 3,
    'Verify EPF Date of Exit and initiate online UAN PF transfer (Form 13)',
    'Transferring EPF (instead of withdrawing) preserves tax-free compounding and continuous 5-year service history across employers or Indian legal entities.',
    '["Confirm KYC (Aadhaar, PAN, Bank) is verified on EPFO Member e-Sewa portal (store UAN last 4 digits only here).","Ensure outgoing employer marks Date of Exit (DOE) after last PF contribution settles.","Submit online One Member - One EPF Account transfer claim (Form 13) to the new PF member ID.","Verify EPS (pension) service transfer status if applicable."]'::jsonb,
    '["EPFO Passbook snapshot (Vault)","UAN reference (last 4 digits only)"]'::jsonb,
    '["Withdrawing PF before 5 years of continuous service, triggering TDS and taxability.","Leaving old PF account un-transferred, risking dormant/mismatch issues later."]'::jsonb,
    'Fragmented retirement corpus, missed EPS service credit, or painful manual joint-declaration corrections later.',
    'Hi [Payroll/HR Team], please confirm when my EPF Date of Exit will be updated on the EPFO portal and whether my PF is managed via EPFO or an Exempted Trust.',
    'https://unifiedportal-mem.epfindia.gov.in/memberinterface/', true, 'me', 'joining_date', 30, array['p1_collect_relieving_and_experience_letters'],
    '{"any":[{"employer_change":true},{"legal_entity_change":true}]}'::jsonb,
    '45 min', '₹0', 'high', 'investments',
    'EPFO Unified Member Portal Guidelines (guidance only)', 1, '2026-03-01'
  ),
  (
    'p3_fnf_settlement_and_form12b_tax', 3,
    'Reconcile F&F settlement sheet, Form 16, and submit Form 12B to new payroll',
    'When switching employers mid-financial year (Apr-Mar), submitting Form 12B prevents double basic-exemption claims and surprise Advance Tax / Section 234B/C interest.',
    '["Check F&F statement line-by-line: salary days, leave encashment, bonus, gratuity (if >=5 yrs), reimbursements, and TDS deducted.","Download YTD income & TDS summary and submit Form 12B to the new employer payroll.","Check AIS / Form 26AS after quarter-end to confirm TDS credit."]'::jsonb,
    '["F&F settlement statement (Vault)","Previous employer YTD tax sheet / Form 16 (Tax & TDS module)"]'::jsonb,
    '["Not declaring previous employer income to the new payroll, causing a large self-assessment tax bill + interest in July."]'::jsonb,
    'Shortfall in TDS resulting in heavy year-end tax liability and interest under Sections 234B/234C.',
    'Hi [Payroll Team], please share my detailed F&F computation sheet and final YTD taxable income/TDS statement so I can submit Form 12B to my new payroll accurately.',
    'https://www.incometax.gov.in/', true, 'me', 'relieving_date', 45, array['p1_collect_relieving_and_experience_letters'],
    '{"any":[{"employer_change":true},{"legal_entity_change":true}]}'::jsonb,
    '1.5 hours', '₹0', 'high', 'tax-tds',
    'Income Tax India Portal Reference (guidance only, not tax advice)', 1, '2026-03-01'
  ),
  (
    'p3_health_insurance_continuity_gap_check', 3,
    'Verify personal & family health insurance continuity during employer gap',
    'Corporate group health cover ends on your Last Working Day; even a 7-day gap between jobs leaves the entire family exposed to hospitalisation bills.',
    '["Check whether you have an independent retail health policy covering all family members (Insurance module).","Confirm exact end date of outgoing corporate GMC cover and start date of incoming corporate cover.","If relying only on corporate cover, inquire about group-to-retail portability at least 45 days before LWD."]'::jsonb,
    '["Personal health policy schedule (Insurance module / Vault)"]'::jsonb,
    '["Assuming corporate insurance continues during garden leave or gap weeks between jobs."]'::jsonb,
    'Zero medical insurance coverage for you or dependents during transition weeks.',
    'Hi [HR Name], does my incoming group health insurance start from Day 1 of joining, and can my parents/spouse be enrolled immediately?',
    null, false, 'me', 'last_working_day', -30, '{}'::text[],
    '{}'::jsonb,
    '45 min', '₹0 (review) or policy premium', 'high', 'insurance',
    'IRDAI Health Portability & Personal Cover Checklist (guidance only)', 1, '2026-03-01'
  ),
  -- Phase 4
  (
    'p4_packers_movers_quotes_and_survey', 4,
    'Get 3 IBA/GST-verified packers & movers quotes with written inventory',
    'Unverified brokers frequently quote low and hold household goods hostage for double the price on delivery day.',
    '["Conduct video or in-person pre-move survey with at least 3 reputable movers.","Verify GSTIN, physical office, and whether employer reimbursement requires GST tax invoice + consignment note (LR).","Get itemised quote covering packing, loading, transport, unloading, unpacking, and stairs/elevator fees."]'::jsonb,
    '["Written quotes & GST invoice requirements (Vault)","Itemised household inventory (Assets & Items module)"]'::jsonb,
    '["Booking solely on the cheapest aggregator quote without verifying GST invoice format required by HR.","Not clarifying floor/no-lift surcharges upfront."]'::jsonb,
    'Damaged goods, ransom-style price hikes in transit, or rejected HR moving reimbursement.',
    'Hi [HR Name], do you have empanelled packers & movers, or do I need 3 competitive quotes plus a GST consignment note (LR) for reimbursement?',
    null, false, 'mover', 'move_out_date', -21, array['p0_budget_envelope_and_buffer'],
    '{"household_goods":{"in":["full","partial"]}}'::jsonb,
    '3 hours', '₹15,000 – ₹85,000', 'high', 'assets-items',
    'Indian Domestic Household Relocation Logistics Guide', 1, '2026-03-01'
  ),
  (
    'p4_transit_insurance_and_high_value_list', 4,
    'Arrange comprehensive transit insurance & keep valuables in personal luggage',
    'Standard carrier liability is minimal; transit insurance requires a declared item-value sheet signed before loading.',
    '["Prepare declared value list for electronics, appliances, and furniture with pre-packing photos.","Confirm policy covers comprehensive transit (not only total loss/accident) and check deductible.","Separate jewellery, cash, original documents, laptops, and hard drives — NEVER hand these to movers."]'::jsonb,
    '["Transit insurance certificate (Vault)","Pre-packing photos of electronics/appliances"]'::jsonb,
    '["Handing original degree certificates, gold, or laptops to packers.","Accepting a handwritten insurance receipt instead of a real insurer policy copy."]'::jsonb,
    'Unrecoverable losses if goods are damaged by monsoon rain, mishandling, or transit accidents.',
    'Hi [HR Name], is transit insurance covered under the relocation reimbursement cap alongside packing charges?',
    null, false, 'me', 'move_out_date', -7, array['p4_packers_movers_quotes_and_survey'],
    '{"household_goods":{"in":["full","partial"]}}'::jsonb,
    '1 hour', '1.5% – 3% of declared goods value', 'high', 'insurance',
    'Indian Domestic Transit Insurance Reference', 1, '2026-03-01'
  ),
  (
    'p4_vehicle_transport_and_rto_noc_prep', 4,
    'Plan car/two-wheeler transport and prepare Parivahan RTO NOC (if inter-state)',
    'Inter-state vehicle moves lasting over 12 months typically require RTO re-registration and road-tax reconciliation; collecting NOC (Form 28) is easiest before leaving the origin state.',
    '["Decide whether to drive, ship via dedicated car carrier, or use Indian Railways parcel (for 2-wheelers).","Check pending traffic e-challans, active insurance, and PUC validity in Vehicles module.","If moving inter-state permanently, review Form 28 NOC requirements on Parivahan portal (store RC last 4 digits only here).","Record odometer reading, fuel level, and 360-degree photos before carrier pickup."]'::jsonb,
    '["RC copy, Insurance, PUC (Vehicles module / Vault)","Hypothecation NOC from lender if under loan"]'::jsonb,
    '["Moving an active-loan vehicle inter-state without checking lender NOC rules.","Shipping vehicle without clearing pending e-challans."]'::jsonb,
    'Fines during destination traffic checks or difficult remote paperwork to obtain origin RTO NOC later.',
    'Hi [HR Name], does the relocation policy cover single-car or two-wheeler carrier transport charges?',
    'https://parivahan.gov.in/', true, 'me', 'move_out_date', -14, array['p0_budget_envelope_and_buffer'],
    '{"owns_vehicle":true}'::jsonb,
    '2 hours', '₹6,000 – ₹25,000 + RTO fees', 'medium', 'vehicles',
    'MoRTH Parivahan Sewa Reference (guidance only)', 1, '2026-03-01'
  ),
  -- Phase 5
  (
    'p5_book_travel_and_keep_gst_boarding_passes', 5,
    'Book flights/trains and retain tax invoices + boarding passes for claims',
    'Employers reimbursing travel almost always require original GST flight/train invoices AND boarding passes.',
    '["Book flexible/reschedulable tickets in case mover pickup slips by a day.","Add company GSTIN on flight booking ONLY if your HR policy explicitly instructs it.","Save PNR, tickets, and boarding passes in Travel module / Vault."]'::jsonb,
    '["Flight/train e-tickets & boarding passes (Travel module / Vault)"]'::jsonb,
    '["Discarding paper/digital boarding passes before submitting HR travel claim."]'::jsonb,
    'Rejected travel reimbursement claim or expensive last-minute fare surge.',
    'Hi [HR Name], should I book relocation travel through the corporate travel desk or book directly and submit invoices + boarding passes?',
    null, false, 'me', 'move_out_date', -14, array['p0_budget_envelope_and_buffer'],
    '{}'::jsonb,
    '45 min', '₹4,000 – ₹25,000 per person', 'medium', 'travel',
    'Indian Corporate Travel Reimbursement Reference', 1, '2026-03-01'
  ),
  (
    'p5_book_temporary_stay', 5,
    'Book temporary stay (hotel / serviced apartment) for initial landing',
    'Having 7-15 days of calm temporary accommodation lets you inspect destination homes in person instead of signing a bad lease remotely.',
    '["Confirm employer-paid guest house / hotel night allowance (commonly 7-15 nights).","Pick accommodation near your office or target residential neighbourhoods.","Keep itemised hotel GST folio separating room tariff from personal extras."]'::jsonb,
    '["Hotel booking confirmation & GST folio (Travel module / Vault)"]'::jsonb,
    '["Mixing laundry/minibar/alcohol onto a single room folio that HR rejects."]'::jsonb,
    'Rushing into a poor-quality long-term rental under pressure.',
    'Hi [HR Name], how many nights of initial hotel/guest-house stay are covered, and is there a per-night tariff cap or preferred partner list?',
    null, false, 'me', 'move_in_date', -10, '{}'::text[],
    '{"destination_mode":{"in":["temporary_first","rent"]}}'::jsonb,
    '1 hour', '₹15,000 – ₹60,000 (7–14 nights)', 'medium', 'travel',
    'Indian Corporate Temporary Stay Policy Checklist', 1, '2026-03-01'
  ),
  (
    'p5_pet_travel_clearance', 5,
    'Arrange pet vaccination certificate, airline/rail crate, and vet fit-to-fly',
    'Indian airlines and Indian Railways AC First Class coupe bookings require recent rabies vaccination records and a vet health certificate within 48-72 hours of travel.',
    '["Verify up-to-date anti-rabies and core vaccination booklet.","Book pet-friendly carrier/cab or Indian Railways First AC coupe request well in advance.","Obtain vet fit-to-travel certificate 48 hours before departure."]'::jsonb,
    '["Pet vaccination booklet & vet certificate (Vault)"]'::jsonb,
    '["Showing up at airport/station without IATA crate or advance pet booking approval."]'::jsonb,
    'Denied boarding for your pet on departure day.',
    'Not HR-owned — confirm pet rules directly with carrier and destination society.',
    null, false, 'family', 'move_out_date', -10, '{}'::text[],
    '{"has_pets":true}'::jsonb,
    '2 hours', '₹3,000 – ₹18,000', 'high', 'travel',
    'Indian Domestic Pet Travel Preparation Checklist', 1, '2026-03-01'
  ),
  -- Phase 6
  (
    'p6_society_onboarding_and_utilities', 6,
    'Complete society move-in, tenant verification, broadband, gas, and water setup',
    'Broadband, LPG/PNG gas, and water purifier installation can take 3-7 days; scheduling them right at move-in avoids losing workdays.',
    '["Submit rent agreement & ID copies to society office / MyGate / NoBrokerHood and pay move-in fee if applicable.","Order fiber broadband installation and verify mobile signal strength inside the home.","Transfer LPG connection (e-SV / TV voucher) or activate piped gas (PNG) and water purifier service.","Inspect delivered mover cartons against LR list BEFORE signing final clean delivery receipt."]'::jsonb,
    '["Rent agreement (Vault)","Society gate pass & LPG transfer voucher"]'::jsonb,
    '["Signing mover delivery slip received in good condition before inspecting TVs, fridge, and fragile boxes."]'::jsonb,
    'No home internet during first workweek and forfeited transit insurance claims for damaged items.',
    'Not HR-owned — coordinate directly with landlord, society office, and utility providers.',
    null, false, 'me', 'move_in_date', 2, array['p2_destination_house_hunt_and_agreement'],
    '{}'::jsonb,
    '4 hours', '₹2,500 – ₹10,000', 'high', 'bills',
    'Indian Home Setup & Utility Activation Checklist', 1, '2026-03-01'
  ),
  (
    'p6_school_admission_and_tc_submission', 6,
    'Submit Transfer Certificate (TC) and finalize destination school admission',
    'Schools require original TC, birth certificate, and previous marksheets within a tight window after provisional admission.',
    '["Submit original TC, previous report cards, and local address proof to the new school.","Arrange school bus/van transport route and uniforms/books."]'::jsonb,
    '["Original Transfer Certificate (Vault copy)","Birth certificate & immunization record (Vault)"]'::jsonb,
    '["Packing original TC inside mover cartons instead of hand-carry folder."]'::jsonb,
    'Delayed school start or forfeited admission seat.',
    'Hi [HR Name], do you provide an employment confirmation letter for local school admission?',
    null, false, 'family', 'move_in_date', 7, array['p0_household_school_elder_alignment'],
    '{"has_children_school":true}'::jsonb,
    '3 hours', 'School admission & transport fees', 'high', 'vault',
    'Indian School Transfer Documentation Reference', 1, '2026-03-01'
  ),
  -- Phase 7
  (
    'p7_day1_onboarding_and_payroll_declarations', 7,
    'Complete Day-1 onboarding, payroll bank setup, and tax regime/HRA declaration',
    'Choosing Old vs New tax regime early and entering accurate bank/UAN details ensures your first salary runs cleanly with zero payroll errors.',
    '["Verify bank account (store last 4 digits only here), PAN, UAN, and new residential address in HRIS.","Submit tax regime choice + Form 12B (if mid-year switch) + HRA declaration (if Old Regime).","Enroll dependents in corporate health insurance within the mandatory onboarding window (typically 15-30 days)."]'::jsonb,
    '["Relieving letter, Form 12B, Rent agreement (Vault)","Dependent details"]'::jsonb,
    '["Missing the 15-30 day dependent enrolment window for corporate health insurance.","Forgetting to declare previous-employer salary in Form 12B."]'::jsonb,
    'Delayed first salary, missed family health enrolment until next renewal year, or wrong TDS.',
    'Hi [HR/Payroll Team], please confirm the exact cut-off date for payroll onboarding, Form 12B submission, and corporate health insurance dependent enrolment.',
    null, false, 'me', 'joining_date', 3, array['p1_collect_relieving_and_experience_letters'],
    '{}'::jsonb,
    '2 hours', '₹0', 'high', 'income-payslips',
    'Indian Corporate Onboarding & Payroll Checklist', 1, '2026-03-01'
  ),
  (
    'p7_submit_relocation_reimbursement_claims', 7,
    'Compile GST bills & boarding passes and submit relocation reimbursement claim',
    'Most Indian corporate relocation policies strictly forfeit reimbursement claims filed beyond 30-60 days of joining.',
    '["Match every bill in your Relocation Costs tracker with its receipt link in Vault.","Attach GST packer invoice + LR copy, flight/train invoices + boarding passes, and hotel GST folio.","Submit claim well ahead of claim deadline and track approval & payout date here."]'::jsonb,
    '["Packer GST invoice + LR (Vault)","Boarding passes & hotel folio (Vault)"]'::jsonb,
    '["Submitting proforma quotes instead of final tax invoices with GSTIN.","Waiting until the final week and discovering a missing LR copy."]'::jsonb,
    'Permanent forfeiture of employer relocation reimbursement.',
    'Hi [HR/Finance Team], I have compiled my relocation bills (movers, travel, temporary stay). Could you verify the claim portal category and final submission deadline?',
    null, false, 'me', 'joining_date', 15, array['p7_day1_onboarding_and_payroll_declarations'],
    '{"company_relocation_policy":{"in":["lump_sum","actuals"]}}'::jsonb,
    '1.5 hours', '₹0 (recovery)', 'high', 'vault',
    'Indian Corporate Expense Claim Compliance Checklist', 1, '2026-03-01'
  ),
  -- Phase 8
  (
    'p8_30d_aadhaar_bank_kyc_address_update', 8,
    '30-Day: Update address on Aadhaar (UIDAI), banks, credit cards, and insurers',
    'Updating Aadhaar first with your registered rent agreement or utility bill unlocks smooth digital KYC updates across banks, mutual funds (KRA), and insurers.',
    '["Submit online address update on myAadhaar using registered rent agreement or utility bill (store Aadhaar last 4 digits only here).","Once updated, refresh communication address on primary bank accounts, credit cards, demat/MF KYC, and insurance policies."]'::jsonb,
    '["Registered rent agreement or recent utility bill (Vault)"]'::jsonb,
    '["Leaving debit/credit card replacement delivery going to your old city address."]'::jsonb,
    'Lost replacement cards/cheque books and KYC friction during claims or renewals.',
    'Not HR-owned — use myAadhaar portal and bank/insurer apps.',
    'https://myaadhaar.uidai.gov.in/', true, 'me', 'move_in_date', 30, array['p6_society_onboarding_and_utilities'],
    '{}'::jsonb,
    '1.5 hours', '₹50 (UIDAI online fee)', 'medium', 'vault',
    'UIDAI myAadhaar Address Update Reference (guidance only)', 1, '2026-03-01'
  ),
  (
    'p8_60d_old_deposit_and_fnf_closure_audit', 8,
    '60-Day: Verify old security deposit refund, F&F payout, and relocation claim credit',
    'Two months post-move is the critical checkpoint to close every lingering receivable before paper trails go cold.',
    '["Confirm full agreed security deposit credit from old landlord.","Verify F&F payout, EPF transfer status (Form 13 settled), and relocation reimbursement credit in bank statement.","Reconcile actual vs budgeted relocation costs and archive closed receipts."]'::jsonb,
    '["Bank credit statements & F&F/EPF passbook (Vault / Net Worth)"]'::jsonb,
    '["Forgetting to follow up on a stalled EPF Form 13 claim until years later."]'::jsonb,
    'Unrecovered deposits or uncredited reimbursements quietly forgotten.',
    'Hi [Payroll Team], it has been 60 days since my move—could you share a status update on any pending F&F / relocation reimbursement credit?',
    null, false, 'me', 'move_in_date', 60, array['p3_epf_uan_exit_and_transfer'],
    '{}'::jsonb,
    '1 hour', '₹0', 'medium', 'net-worth',
    'Personal-Record 60-Day Post-Relocation Audit', 1, '2026-03-01'
  ),
  (
    'p8_90d_rto_voter_and_long_term_settle_review', 8,
    '90-Day: Review vehicle RTO re-registration timeline, voter ID, and local routine',
    'By 90 days you know whether the move is long-term — the right moment to plan inter-state RTO re-registration (within statutory 12-month window) and close out your relocation plan.',
    '["If vehicle moved inter-state, check RTO re-registration & road-tax timeline on Parivahan (and origin state tax refund eligibility).","Update Voter ID constituency online via ECI portal if settling long-term.","Review final cost vs budget summary and mark the relocation plan Done once open items close."]'::jsonb,
    '["Vehicle NOC / insurance (Vehicles module)","Updated address proof (Vault)"]'::jsonb,
    '["Letting the statutory 12-month inter-state vehicle window lapse without checking destination state RTO rules."]'::jsonb,
    'Traffic penalties for un-registered out-of-state vehicles or missed local voter registration.',
    'Not HR-owned — verify destination state RTO requirements on Parivahan.',
    'https://voters.eci.gov.in/', true, 'me', 'move_in_date', 90, array['p8_30d_aadhaar_bank_kyc_address_update'],
    '{}'::jsonb,
    '1 hour', 'State RTO road tax (if re-registering vehicle)', 'low', 'vehicles',
    'MoRTH Parivahan & Election Commission of India Reference (guidance only)', 1, '2026-03-01'
  )
on conflict (key) do update set
  phase = excluded.phase,
  title = excluded.title,
  why = excluded.why,
  how_steps = excluded.how_steps,
  docs_needed = excluded.docs_needed,
  mistakes = excluded.mistakes,
  skip_consequence = excluded.skip_consequence,
  ask_hr_script = excluded.ask_hr_script,
  official_link = excluded.official_link,
  link_verified = excluded.link_verified,
  owner_default = excluded.owner_default,
  due_anchor = excluded.due_anchor,
  due_offset_days = excluded.due_offset_days,
  depends_on_keys = excluded.depends_on_keys,
  applies_if = excluded.applies_if,
  est_time = excluded.est_time,
  est_cost_range = excluded.est_cost_range,
  risk_level = excluded.risk_level,
  linked_module = excluded.linked_module,
  source = excluded.source,
  version = excluded.version,
  last_verified = excluded.last_verified,
  updated_at = now();

-- ROLLBACK
-- drop table if exists relocation_costs;
-- drop table if exists relocation_tasks;
-- drop table if exists relocation_templates;
-- drop table if exists relocation_plans;
