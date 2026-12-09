import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Bath,
  BedDouble,
  Box,
  Edit3,
  Home,
  Monitor,
  Plus,
  RotateCcw,
  Sofa,
  Sun,
  Utensils,
  X,
} from 'lucide-react';
import { formatInr, type RoomSummaryStat } from '../engine';
import {
  HOME_ROOM_TYPES,
  type HomeAttachment,
  type HomeRoom,
  type HomeRoomDraft,
  type HomeRoomType,
} from '../types';
import { HomeAttachmentThumb } from './HomeAttachmentThumb';

export function getRoomIcon(type: HomeRoomType) {
  switch (type) {
    case 'bedroom':
      return BedDouble;
    case 'study':
      return Monitor;
    case 'drawing':
      return Sofa;
    case 'kitchen-link':
      return Utensils;
    case 'bathroom':
      return Bath;
    case 'balcony':
      return Sun;
    case 'storage':
      return Box;
    default:
      return Home;
  }
}

export function getRoomTypeLabel(type: HomeRoomType): string {
  switch (type) {
    case 'bedroom':
      return 'Bedroom';
    case 'study':
      return 'Study / IT & Network';
    case 'drawing':
      return 'Drawing / Living Room';
    case 'kitchen-link':
      return 'Kitchen (Module Link)';
    case 'bathroom':
      return 'Bathroom';
    case 'balcony':
      return 'Balcony';
    case 'storage':
      return 'Storage';
    default:
      return 'Custom Room';
  }
}

interface FloorPlanRoomsViewProps {
  rooms: HomeRoom[];
  roomSummaries: Record<string, RoomSummaryStat>;
  attachmentMap: Map<string, HomeAttachment>;
  kitchenLiveSummary: { total: number; attention: number };
  totalHomeValueInr: number;
  totalItemsCount: number;
  totalAttentionCount: number;
  onOpenRoom: (roomId: string) => void;
  onQuickAddInRoom: (roomId: string) => void;
  onCreateRoom: (
    draft: HomeRoomDraft,
    options?: { photoFile?: { blob: Blob; name?: string } },
  ) => Promise<HomeRoom>;
  onUpdateRoom: (
    id: string,
    patch: Partial<HomeRoomDraft> & { photoAttachmentId?: string | null },
    options?: { photoFile?: { blob: Blob; name?: string } },
  ) => Promise<HomeRoom>;
  onArchiveRoom: (room: HomeRoom) => Promise<void>;
  onRestoreRoom: (room: HomeRoom) => Promise<void>;
}

export const FloorPlanRoomsView: React.FC<FloorPlanRoomsViewProps> = ({
  rooms,
  roomSummaries,
  attachmentMap,
  kitchenLiveSummary,
  totalHomeValueInr,
  totalItemsCount,
  totalAttentionCount,
  onOpenRoom,
  onQuickAddInRoom,
  onCreateRoom,
  onUpdateRoom,
  onArchiveRoom,
  onRestoreRoom,
}) => {
  const [showArchived, setShowArchived] = useState(false);
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<HomeRoom | null>(null);

  // Room form state
  const [name, setName] = useState('');
  const [type, setType] = useState<HomeRoomType>('custom');
  const [floor, setFloor] = useState('');
  const [notes, setNotes] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const visibleRooms = rooms.filter((r) => (showArchived ? r.archived : !r.archived));
  const archivedCount = rooms.filter((r) => r.archived).length;

  const openAddModal = () => {
    setEditingRoom(null);
    setName('');
    setType('custom');
    setFloor('');
    setNotes('');
    setPhotoFile(null);
    setFormError('');
    setRoomModalOpen(true);
  };

  const openEditModal = (room: HomeRoom) => {
    setEditingRoom(room);
    setName(room.name);
    setType(room.type);
    setFloor(room.floor ?? '');
    setNotes(room.notes ?? '');
    setPhotoFile(null);
    setFormError('');
    setRoomModalOpen(true);
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!name.trim()) {
      setFormError('Room name is required.');
      return;
    }
    setSaving(true);
    try {
      const photoOption = photoFile ? { photoFile: { blob: photoFile, name: photoFile.name } } : undefined;
      if (editingRoom) {
        await onUpdateRoom(
          editingRoom.id,
          {
            name: name.trim(),
            type,
            floor: floor.trim() || undefined,
            notes: notes.trim() || undefined,
          },
          photoOption,
        );
      } else {
        await onCreateRoom(
          {
            name: name.trim(),
            type,
            floor: floor.trim() || undefined,
            notes: notes.trim() || undefined,
            zones: [],
            tags: [],
            linkedModuleRoute: type === 'kitchen-link' ? '/personal/kitchen' : undefined,
          },
          photoOption,
        );
      }
      setRoomModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save room.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Home Overview Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active rooms</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {rooms.filter((r) => !r.archived).length}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Tracked items</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {totalItemsCount}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total value (INR)</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatInr(totalHomeValueInr)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Needs attention</div>
          <div
            className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
              totalAttentionCount > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {totalAttentionCount}
          </div>
        </div>
      </div>

      {/* Floor-plan Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Rooms Floor Plan
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tap any room to manage zones, items, photos, and maintenance. Kitchen opens your Kitchen module directly.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {archivedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{showArchived ? 'Active Rooms' : `Archived (${archivedCount})`}</span>
            </button>
          )}
          <button
            type="button"
            onClick={openAddModal}
            className="min-h-[40px] px-3.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Room</span>
          </button>
        </div>
      </div>

      {/* Responsive Floor-Plan-Style Grid of Room Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5">
        {visibleRooms.map((room) => {
          const Icon = getRoomIcon(room.type);
          const stat = roomSummaries[room.id] ?? {
            roomId: room.id,
            itemCount: 0,
            totalValueInr: 0,
            attentionCount: 0,
          };
          const cover = room.photoAttachmentId ? attachmentMap.get(room.photoAttachmentId) : undefined;
          const isKitchenLink = room.type === 'kitchen-link' || Boolean(room.linkedModuleRoute);
          // Give primary rooms (Drawing Room, Study Room, Bedroom) slightly wider architectural spans on 12-col desktop grid
          const spanClass =
            room.type === 'study' || room.type === 'drawing' || room.type === 'bedroom'
              ? 'lg:col-span-4'
              : 'lg:col-span-3';

          return (
            <div
              key={room.id}
              className={`${spanClass} group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between transition-colors hover:border-teal-500/60`}
            >
              {/* Cover Photo Strip (only when photo attached, else crisp architectural header) */}
              {cover && (
                <div className="relative h-28 w-full overflow-hidden border-b border-slate-200 dark:border-slate-800">
                  <HomeAttachmentThumb attachment={cover} alt={room.name} />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/15 to-transparent" />
                  <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between text-white">
                    <span className="text-sm font-semibold truncate">{room.name}</span>
                    {room.floor && <span className="text-[11px] opacity-90">{room.floor}</span>}
                  </div>
                </div>
              )}

              <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 shrink-0">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {room.name}
                      </h3>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {[
                          room.floor,
                          isKitchenLink
                            ? 'Linked to Kitchen module'
                            : room.zones.length > 0
                              ? `${room.zones.length} ${room.zones.length === 1 ? 'zone' : 'zones'}`
                              : getRoomTypeLabel(room.type),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>

                  {/* Room Controls */}
                  <div className="flex items-center gap-1 shrink-0">
                    {!room.archived && !isKitchenLink && (
                      <button
                        type="button"
                        onClick={() => onQuickAddInRoom(room.id)}
                        aria-label={`Quick add item in ${room.name}`}
                        title={`Add item to ${room.name}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-teal-50 dark:hover:bg-teal-950/50 hover:text-teal-700 dark:hover:text-teal-300 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditModal(room)}
                      aria-label={`Edit ${room.name}`}
                      title={`Edit ${room.name}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {room.notes && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {room.notes}
                  </p>
                )}

                {/* Metrics & Action Footer */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                  {isKitchenLink ? (
                    <>
                      <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {kitchenLiveSummary.total} items
                        {kitchenLiveSummary.attention > 0
                          ? ` · ${kitchenLiveSummary.attention} needed`
                          : ''}
                      </div>
                      <Link
                        to={room.linkedModuleRoute || '/personal/kitchen'}
                        className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
                      >
                        <span>Open Kitchen</span>
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    </>
                  ) : room.archived ? (
                    <>
                      <span className="text-slate-500 dark:text-slate-400">Archived room</span>
                      <button
                        type="button"
                        onClick={() => void onRestoreRoom(room)}
                        className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Restore</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300 min-w-0">
                        <span>
                          {stat.itemCount} {stat.itemCount === 1 ? 'item' : 'items'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatInr(stat.totalValueInr)}</span>
                        {stat.attentionCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              {stat.attentionCount}
                            </span>
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenRoom(room.id)}
                        className="font-semibold text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Open
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add / Edit Room Modal */}
      {roomModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="room-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3
                id="room-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                {editingRoom ? `Edit ${editingRoom.name}` : 'Add Room'}
              </h3>
              <button
                type="button"
                onClick={() => setRoomModalOpen(false)}
                aria-label="Close room dialog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveRoom(e)} className="space-y-3.5">
              <div>
                <label
                  htmlFor="hi-room-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Room name *
                </label>
                <input
                  id="hi-room-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Guest Bedroom, Puja Room, Garage"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="hi-room-type"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Room template
                  </label>
                  <select
                    id="hi-room-type"
                    value={type}
                    onChange={(e) => setType(e.target.value as HomeRoomType)}
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {HOME_ROOM_TYPES.map((rt) => (
                      <option key={rt} value={rt}>
                        {getRoomTypeLabel(rt)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="hi-room-floor"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Floor (optional)
                  </label>
                  <input
                    id="hi-room-floor"
                    type="text"
                    value={floor}
                    onChange={(e) => setFloor(e.target.value)}
                    placeholder="e.g. Ground, 1st"
                    className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="hi-room-photo"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Room photo (optional, compressed locally)
                </label>
                <input
                  id="hi-room-photo"
                  type="file"
                  accept="image/*"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:text-xs file:font-medium"
                />
              </div>

              <div>
                <label
                  htmlFor="hi-room-notes"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Notes
                </label>
                <textarea
                  id="hi-room-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Dimensions, paint code, or overview notes"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                {editingRoom && !editingRoom.archived ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await onArchiveRoom(editingRoom);
                      setRoomModalOpen(false);
                    }}
                    className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                  >
                    Archive room
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRoomModalOpen(false)}
                    className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[40px] px-4 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    {saving ? 'Saving...' : editingRoom ? 'Save Changes' : 'Create Room'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
