import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import {
  addNoteCategory,
  archiveNoteEntry,
  createNoteEntry,
  decryptNoteEntry,
  deleteNoteEntry,
  getNoteCategories,
  hasVaultPassphrase,
  permanentlyDeleteNoteEntry,
  restoreNoteEntry,
  setupVaultPassphrase,
  updateNoteEntry,
  verifyVaultPassphrase,
} from '../storage';
import { hydrateNotesVaultFromPostgres } from '../postgresSync';
import {
  createSampleEntries,
  type NoteEntry,
  type NoteEntryDraft,
} from '../types';

export const VAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes idle auto-lock

export function useNotesVault() {
  const allEntries = useLiveQuery(() => db.notesEntries.toArray(), [], [] as NoteEntry[]);
  const [hasPassphrase, setHasPassphrase] = useState(false);
  const [passphrase, setPassphrase] = useState<string | null>(null);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, NoteEntry>>({});
  const [categories, setCategories] = useState<string[]>([]);
  const [idleRemainingSec, setIdleRemainingSec] = useState<number>(300);

  const lastActivityRef = useRef<number>(Date.now());
  const clipboardTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void hydrateNotesVaultFromPostgres();
    void hasVaultPassphrase().then(setHasPassphrase);
    void getNoteCategories().then(setCategories);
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
      setCategories(await getNoteCategories());
      return created;
    },
    [passphrase],
  );

  const updateEntry = useCallback(
    async (id: string, patch: Partial<NoteEntryDraft>) => {
      const updated = await updateNoteEntry(id, patch, passphrase ?? undefined);
      setCategories(await getNoteCategories());
      return updated;
    },
    [passphrase],
  );

  const archiveWithUndo = useCallback(async (entry: NoteEntry) => {
    await archiveNoteEntry(entry.id);
    toast('Note archived', {
      description: entry.title,
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreNoteEntry(entry.id).then(() => toast.success('Note restored'));
        },
      },
    });
  }, []);

  const deleteWithUndo = useCallback(async (entry: NoteEntry) => {
    await deleteNoteEntry(entry.id);
    toast('Moved to Trash', {
      description: entry.title,
      action: {
        label: 'Undo',
        onClick: () => {
          void restoreNoteEntry(entry.id).then(() => toast.success('Restored from Trash'));
        },
      },
    });
  }, []);

  const restoreEntry = useCallback(async (id: string) => {
    await restoreNoteEntry(id);
    toast.success('Note restored');
  }, []);

  const purgeEntry = useCallback(async (id: string) => {
    await permanentlyDeleteNoteEntry(id);
    toast.success('Permanently deleted');
  }, []);

  const addCategory = useCallback(async (name: string) => {
    const next = await addNoteCategory(name);
    setCategories(next);
  }, []);

  const loadSampleEntries = useCallback(async () => {
    const samples = createSampleEntries();
    for (const s of samples) {
      await createNoteEntry(s);
    }
    setCategories(await getNoteCategories());
    toast.success(`Added ${samples.length} example notes.`);
  }, []);

  /**
   * Copies text to clipboard; for sensitive values, schedules a best-effort
   * clipboard clear after 30 seconds where the browser permits.
   */
  const copyToClipboard = useCallback(async (text: string, opts?: { sensitive?: boolean; label?: string }) => {
    try {
      await navigator.clipboard.writeText(text);
      if (opts?.sensitive) {
        if (clipboardTimerRef.current !== null) {
          window.clearTimeout(clipboardTimerRef.current);
        }
        toast.success(`${opts.label ?? 'Value'} copied — clipboard will auto-clear in 30s.`);
        clipboardTimerRef.current = window.setTimeout(() => {
          void navigator.clipboard.writeText('').catch(() => {
            // Browser may deny clipboard writes if tab is unfocused; fail silently
          });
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

  // Resolved list combining plain entries with in-memory decrypted entries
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
    isUnlocked: Boolean(passphrase),
    hasPassphrase,
    idleRemainingSec,
    categories,
    allTags,
    setupPassphrase,
    unlockVault,
    lockVault,
    createEntry,
    updateEntry,
    archiveWithUndo,
    deleteWithUndo,
    restoreEntry,
    purgeEntry,
    addCategory,
    loadSampleEntries,
    copyToClipboard,
  };
}
