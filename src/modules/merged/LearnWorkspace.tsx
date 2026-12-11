import React from 'react';
import { useLocation } from 'react-router-dom';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { LanguageCompanionModule } from '../personal/LanguageCompanionModule';
import { CertPrepModule } from '../professional/CertPrepModule';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';

type LearnTab = 'languages' | 'certifications' | 'custom-decks';

function resolveLearnTab(search: string): LearnTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'certifications') return 'certifications';
  if (tab === 'custom-decks') return 'custom-decks';
  return 'languages';
}

export const LearnWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveLearnTab(location.search);

  return (
    <ModuleShell moduleId="learn">
      <EmbeddedModuleProvider>
        {activeTab === 'languages' && <LanguageCompanionModule />}
        {activeTab === 'certifications' && <CertPrepModule />}
        {activeTab === 'custom-decks' && (
          <div className="space-y-8">
            <StructuredCollectionPanel
              apiSlug="learn-custom-decks"
              itemLabel="Custom Deck"
              primaryField="title"
              subtitleField="topic"
              fields={[
                { key: 'title', label: 'Deck Title', kind: 'text', required: true, placeholder: 'System Design Patterns / Mental Models' },
                { key: 'topic', label: 'Topic', kind: 'text', defaultValue: 'General' },
                { key: 'description', label: 'Description', kind: 'textarea' },
              ]}
              metrics={[
                { label: 'Custom Decks', compute: (rows) => String(rows.length) },
              ]}
            />
            <StructuredCollectionPanel
              apiSlug="learn-custom-cards"
              itemLabel="Flashcard"
              primaryField="frontText"
              subtitleField="status"
              fields={[
                { key: 'frontText', label: 'Front / Prompt', kind: 'text', required: true },
                { key: 'backText', label: 'Back / Answer', kind: 'textarea', required: true },
                { key: 'hint', label: 'Hint', kind: 'text' },
                { key: 'leitnerBox', label: 'Leitner Box (1-5)', kind: 'number', defaultValue: 1 },
                { key: 'nextReviewDate', label: 'Next Review Date', kind: 'date' },
                {
                  key: 'status',
                  label: 'Status',
                  kind: 'select',
                  options: [
                    { value: 'active', label: 'Active' },
                    { value: 'mastered', label: 'Mastered' },
                    { value: 'paused', label: 'Paused' },
                  ],
                  defaultValue: 'active',
                },
              ]}
              metrics={[
                { label: 'Custom Cards', compute: (rows) => String(rows.length) },
                { label: 'Mastered', compute: (rows) => String(rows.filter((r) => r.status === 'mastered').length) },
              ]}
            />
          </div>
        )}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default LearnWorkspace;
