import React from 'react';
import { useLocation } from 'react-router-dom';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import HomeInventoryModule from '../home-inventory';
import { HomeMaintenanceModule } from '../personal/HomeMaintenanceModule';
import PersonalThingsModule from '../personal-things';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';

type AssetsTab = 'rooms' | 'categories' | 'carry' | 'maintenance' | 'lending' | 'wishlist';

function resolveAssetsTab(search: string): AssetsTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'categories') return 'categories';
  if (tab === 'carry') return 'carry';
  if (tab === 'maintenance') return 'maintenance';
  if (tab === 'lending') return 'lending';
  if (tab === 'wishlist') return 'wishlist';
  return 'rooms';
}

export const AssetsItemsWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveAssetsTab(location.search);

  return (
    <ModuleShell moduleId="assets-items">
      <EmbeddedModuleProvider>
        {activeTab === 'rooms' && <HomeInventoryModule />}
        {activeTab === 'categories' && <PersonalThingsModule />}
        {activeTab === 'maintenance' && <HomeMaintenanceModule />}
        {activeTab === 'carry' && (
          <StructuredCollectionPanel
            apiSlug="asset-carry-checklists"
            isSensitive
            itemLabel="Carry Checklist"
            primaryField="name"
            fields={[
              { key: 'name', label: 'Checklist Name', kind: 'text', required: true, placeholder: 'Everyday Carry / Flight Bag / Office Pack' },
              { key: 'notes', label: 'Checklist Items & Notes', kind: 'textarea', placeholder: 'Laptop, Charger, USB-C Hub, Passport, Keys...' },
            ]}
            metrics={[
              { label: 'Carry Lists', compute: (rows) => String(rows.length) },
            ]}
          />
        )}
        {activeTab === 'lending' && (
          <StructuredCollectionPanel
            apiSlug="asset-lends"
            isSensitive
            itemLabel="Lend / Borrow Record"
            primaryField="person"
            subtitleField="direction"
            fields={[
              { key: 'person', label: 'Person', kind: 'text', required: true, placeholder: 'Colleague or friend name' },
              {
                key: 'direction',
                label: 'Direction',
                kind: 'select',
                options: [
                  { value: 'lent-out', label: 'Lent Out' },
                  { value: 'borrowed', label: 'Borrowed' },
                ],
                defaultValue: 'lent-out',
              },
              { key: 'itemName', label: 'Item Name', kind: 'text', required: true, placeholder: 'Camera lens, Drill, Book...' },
              { key: 'lendDate', label: 'Lend Date', kind: 'date', required: true },
              { key: 'expectedReturnDate', label: 'Expected Return', kind: 'date' },
              { key: 'returnedOn', label: 'Returned On', kind: 'date' },
              { key: 'notes', label: 'Notes', kind: 'textarea' },
            ]}
            metrics={[
              { label: 'Total Records', compute: (rows) => String(rows.length) },
              { label: 'Currently Open', compute: (rows) => String(rows.filter((r) => !r.returnedOn).length) },
            ]}
          />
        )}
        {activeTab === 'wishlist' && (
          <StructuredCollectionPanel
            apiSlug="assets-items"
            isSensitive
            itemLabel="Wishlist Asset"
            primaryField="name"
            subtitleField="category"
            extraPayload={{ isWishlist: true, scope: 'personal' }}
            fields={[
              { key: 'name', label: 'Planned Purchase', kind: 'text', required: true },
              { key: 'category', label: 'Category', kind: 'text', defaultValue: 'Home & Gear' },
              { key: 'brand', label: 'Preferred Brand', kind: 'text' },
              { key: 'currentValue', label: 'Estimated Budget (INR)', kind: 'number' },
              { key: 'notes', label: 'Notes', kind: 'textarea' },
            ]}
            metrics={[
              { label: 'Wishlist Items', compute: (rows) => String(rows.filter((r) => r.isWishlist).length) },
            ]}
          />
        )}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default AssetsItemsWorkspace;
