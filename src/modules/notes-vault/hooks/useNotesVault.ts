import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useDbModuleCollection } from '../../../hooks/useDbModuleCollection';
import { notifyModuleUpdated } from '../../../lib/postgres-sync-helper';
import {
  addNoteCategory,
  archiveNoteEntry,
  createNoteEntry,
  decryptNoteEntry,
  deleteNoteEntry,
  getNoteCategories,
  hasVaultPassphrase,
  importRawJsonEntries,
  permanentlyDeleteNoteEntry,
  restoreNoteEntry,
  setupVaultPassphrase,
  updateNoteEntry,
  verifyVaultPassphrase,
} from '../storage';
import { mapNoteEntryToPgPayload, mapPgRowToNoteEntry } from '../postgresSync';
import type { NoteEntry, NoteEntryDraft } from '../types';

export const VAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes idle auto-lock

export function useNotesVault() {
  const {
    items: allEntries,
    loaded,
    syncing,
    dbError,
    reload: reloadCollection,
  } = useDbModuleCollection<NoteEntry>({
    moduleId: 'notes-vault',
    apiSlug: 'notes-vault',
    toApiPayload: mapNoteEntryToPgPayload,
    fromApiRow: mapPgRowToNoteEntry,
    mirrorToDexie: false,
    includeArchived: true,
  });
  const [hasPassphrase, setHasPassphrase] = useState(false);
  const [passphrase, setPassphrase] = useState<string | null>(null);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, NoteEntry>>({});
  const [categories, setCategories] = useState<string[]>([]);
  const [idleRemainingSec, setIdleRemainingSec] = useState<number>(300);

  const lastActivityRef = useRef<number>(Date.now());
  const clipboardTimerRef = useRef<number | null>(null);

  const reloadNotes = useCallback(async () => {
    try {
      const [, hasPass, cats] = await Promise.all([
        reloadCollection({ includeArchived: true }),
        hasVaultPassphrase(),
        getNoteCategories(),
      ]);
      setHasPassphrase(hasPass);
      setCategories(cats);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load Notes Vault from Postgres.');
    }
  }, [reloadCollection]);

  useEffect(() => {
    void hasVaultPassphrase().then(setHasPassphrase).catch(() => {});
    void getNoteCategories().then(setCategories).catch(() => {});
    const onLevel2 = () => {
      void hasVaultPassphrase().then(setHasPassphrase).catch(() => {});
      void getNoteCategories().then(setCategories).catch(() => {});
    };
    window.addEventListener('pr:level2-unlocked', onLevel2);
    return () => window.removeEventListener('pr:level2-unlocked', onLevel2);
  }, []);

  const lockVault = useCallback((reason?: string) => {
    setPassphrase(null);
    setDecryptedMap({});
    if (reason) toast.info(reason);
  }, []);

  // 5-minute idle auto-lock timer while unlocked
  useEffect(() => {
    if (!passphrase) return;
    lastActivityRef.current = Date.now();
    setIdleRemainingSec(Math.ceil(VAULT_IDLE_TIMEOUT_MS / 1000));

    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'mousemove', 'touchstart'];
    for (const ev of events) {
      window.addEventListener(ev, bump, { passive: true });
    }

    const interval = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = Math.max(0, Math.ceil((VAULT_IDLE_TIMEOUT_MS - elapsed) / 1000));
      setIdleRemainingSec(remaining);
      if (elapsed >= VAULT_IDLE_TIMEOUT_MS) {
        lockVault('Notes Vault locked after 5 minutes of inactivity.');
      }
    }, 1000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, bump);
      }
      window.clearInterval(interval);
    };
  }, [passphrase, lockVault]);

  // Decrypt all sensitive entries in memory whenever unlocked & entries change
  useEffect(() => {
    if (!passphrase) {
      setDecryptedMap({});
      return;
    }
    let active = true;
    const sensitiveEntries = allEntries.filter((e) => e.sensitive && e.encryptedPayload);

    void Promise.all(
      sensitiveEntries.map(async (entry) => {
        try {
          const dec = await decryptNoteEntry(entry, passphrase);
          return [entry.id, dec] as const;
        } catch {
          return null;
        }
      }),
    ).then((pairs) => {
      if (!active) return;
      const next: Record<string, NoteEntry> = {};
      for (const p of pairs) {
        if (p) next[p[0]] = p[1];
      }
      setDecryptedMap(next);
    });

    return () => {
      active = false;
    };
  }, [allEntries, passphrase]);

  const setupPassphrase = useCallback(async (newPass: string) => {
    await setupVaultPassphrase(newPass);
    setHasPassphrase(true);
    setPassphrase(newPass);
    toast.success('Vault passphrase set. Sensitive entries will be AES-256-GCM encrypted.');
  }, []);

  const unlockVault = useCallback(async (candidate: string): Promise<boolean> => {
    const ok = await verifyVaultPassphrase(candidate);
    if (ok) {
      setPassphrase(candidate);
      lastActivityRef.current = Date.now();
      toast.success('Sensitive notes unlocked for 5 minutes.');
      return true;
    }
    return false;
  }, []);

  const createEntry = useCallback(
    async (draft: NoteEntryDraft) => {
    const created = await createNoteEntry(draft, passphrase ?? undefined);
      await reloadNotes();
      notifyModuleUpdated('notes-vault');
      return created;
    },
    [passphrase, reloadNotes],
  );

  const updateEntry = useCallback(
    async (id: string, patch: Partial<NoteEntryDraft>) => {
      const updated = await updateNoteEntry(id, patch, passphrase ?? undefined);
      await reloadNotes();
      return updated;
    },
    [passphrase, reloadNotes],
  );

  const archiveWithUndo = useCallback(
    async (entry: NoteEntry) => {
      await archiveNoteEntry(entry.id);
      await reloadNotes();
      toast('Note archived', {
        description: entry.title,
        action: {
          label: 'Undo',
          onClick: () => {
            void restoreNoteEntry(entry.id).then(async () => {
              await reloadNotes();
              toast.success('Note restored');
            });
          },
        },
      });
    },
    [reloadNotes],
  );

  const deleteWithUndo = useCallback(
    async (entry: NoteEntry) => {
      await deleteNoteEntry(entry.id);
      await reloadNotes();
      toast('Moved to Trash', {
        description: entry.title,
        action: {
          label: 'Undo',
          onClick: () => {
            void restoreNoteEntry(entry.id).then(async () => {
              await reloadNotes();
              toast.success('Restored from Trash');
            });
          },
        },
      });
    },
    [reloadNotes],
  );

  const restoreEntry = useCallback(
    async (id: string) => {
      await restoreNoteEntry(id);
      await reloadNotes();
      toast.success('Note restored');
    },
    [reloadNotes],
  );

  const purgeEntry = useCallback(
    async (id: string) => {
      await permanentlyDeleteNoteEntry(id);
      await reloadNotes();
      toast.success('Permanently deleted');
    },
    [reloadNotes],
  );

  const importJson = useCallback(
    async (rawJson: string): Promise<number> => {
      const count = await importRawJsonEntries(rawJson);
      await reloadNotes();
      return count;
    },
    [reloadNotes],
  );

  const addCategory = useCallback(async (name: string) => {
    const next = await addNoteCategory(name);
    setCategories(next);
  }, []);

  const copyToClipboard = useCallback(async (text: string, opts?: { sensitive?: boolean; label?: string }) => {
    try {
      await navigator.clipboard.writeText(text);
      if (opts?.sensitive) {
        if (clipboardTimerRef.current !== null) {
          window.clearTimeout(clipboardTimerRef.current);
        }
        toast.success(`${opts.label ?? 'Value'} copied — clipboard will auto-clear in 30s.`);
        clipboardTimerRef.current = window.setTimeout(() => {
          void navigator.clipboard.writeText('').catch(() => {});
        }, 30_000);
      } else {
        toast.success(`${opts?.label ?? 'Copied'} to clipboard.`);
      }
    } catch {
      toast.error('Clipboard access was denied by the browser.');
    }
  }, []);

  useEffect(() => {
    return () => {
      if (clipboardTimerRef.current !== null) {
        window.clearTimeout(clipboardTimerRef.current);
      }
    };
  }, []);

  const hydratedEntries = useMemo(
    () => allEntries.map((e) => (e.sensitive && decryptedMap[e.id] ? decryptedMap[e.id] : e)),
    [allEntries, decryptedMap],
  );

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const e of allEntries) {
      if (!e.deletedAt) {
        for (const t of e.tags) set.add(t);
      }
    }
    return Array.from(set).sort();
  }, [allEntries]);

  return {
    rawEntries: allEntries,
    entries: hydratedEntries,
    decryptedMap,
    loaded,
    syncing,
    dbError,
    isUnlocked: Boolean(passphrase),
    hasPassphrase,
    idleRemainingSec,
    categories,
    allTags,
    reloadNotes,
    setupPassphrase,
    unlockVault,
    lockVault,
    createEntry,
    updateEntry,
    archiveWithUndo,
    deleteWithUndo,
    restoreEntry,
    purgeEntry,
    importJson,
    addCategory,
    copyToClipboard,
  };
}
