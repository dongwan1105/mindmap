import { create } from "zustand";
import { nanoid } from "nanoid";
import type { MindFolder, MindMap, MindNode } from "../types";
import type { StorageAdapter } from "../storage/types";
import { localStorageAdapter } from "../storage/local";
import { DEFAULT_THEME, type ThemeId } from "../themes";
import { currentCenters } from "../layout/positions";

const THEME_KEY = "mindmap.theme";
const CURRENT_KEY = "mindmap.currentMapId";
const NAME_KEY = "mindmap.workspaceName";
const NAME_AT_KEY = "mindmap.workspaceNameAt";

export const DEFAULT_WORKSPACE_NAME = "마인드맵";

const storage: StorageAdapter = localStorageAdapter;

interface MapState {
  folders: MindFolder[];
  maps: MindMap[];
  nodes: MindNode[];
  currentMapId: string | null;
  selectedNodeId: string | null;
  editingNodeId: string | null;
  /** 글자를 눌러 편집을 시작한 경우 그 첫 글자 */
  editingInitial: string | null;
  loaded: boolean;

  load: () => Promise<void>;

  createFolder: (name?: string) => void;
  renameFolder: (id: string, name: string) => void;
  deleteFolder: (id: string) => void;
  toggleFolder: (id: string) => void;
  /** 맵을 폴더 안/밖으로 옮긴다. beforeMapId 자리 앞에 끼워 넣는다 */
  moveMapToFolder: (mapId: string, folderId: string | null, beforeMapId?: string | null) => void;
  reorderFolders: (orderedIds: string[]) => void;

  createMap: (title?: string, folderId?: string | null) => void;
  deleteMap: (id: string) => void;
  renameMap: (id: string, title: string) => void;
  /** 목록에 보이는 순서대로 맵 순서를 다시 매긴다 */
  reorderMaps: (orderedIds: string[]) => void;
  selectMap: (id: string) => void;

  /**
   * 카드 선택. 꾸미기 바는 사용자가 직접 카드를 눌렀을 때만 띄운다
   * (카드를 만들고 Enter를 친 직후처럼, 선택이 곁다리로 생길 때는 뜨지 않게)
   */
  selectNode: (id: string | null, opts?: { showBar?: boolean }) => void;
  /** 꾸미기 바가 떠 있는지 */
  barOpen: boolean;
  startEditing: (id: string | null, initialText?: string) => void;
  updateNodeText: (id: string, text: string) => void;
  addChild: (parentId: string) => string;
  /** 같은 맵에 메인 카드를 하나 더 만든다. 좌표를 주면 그 자리에 */
  addRoot: (mapId: string, x?: number, y?: number) => string;
  addSibling: (nodeId: string) => string | null;
  deleteNode: (id: string) => void;
  toggleCollapse: (id: string) => void;
  moveNode: (id: string, newParentId: string) => void;
  setNodePosition: (id: string, x: number, y: number) => void;
  setNodeStyle: (
    id: string,
    style: { color?: string | null; bg?: string | null; bold?: boolean },
  ) => void;
  /** 이 카드의 하위 카드들을 자동 배치로 되돌린다 (직접 옮긴 좌표 해제) */
  arrangeChildren: (id: string) => void;
  resetPositions: (mapId: string) => void;

  /** 서버에서 받은 행을 updatedAt 기준으로 병합한다. 더 오래된 행은 무시. */
  mergeRemote: (folders: MindFolder[], maps: MindMap[], nodes: MindNode[]) => void;
  /** 맵이 하나도 없으면 첫 맵을 만든다. */
  ensureFirstMap: () => void;
  /** 로그아웃 시 로컬 캐시를 비운다. */
  clearLocal: () => void;

  /** 캔버스 대신 띄울 화면 */
  panel: "map" | "trash" | "help";
  setPanel: (panel: "map" | "trash" | "help") => void;
  restoreMap: (id: string) => void;
  restoreNode: (id: string) => void;
  purgeMap: (id: string) => void;
  purgeNode: (id: string) => void;
  emptyTrash: () => void;
  /** 서버에서 영구 삭제된 행을 로컬에서도 없앤다 (다른 기기의 삭제 반영) */
  removeLocal: (folderIds: string[], mapIds: string[], nodeIds: string[]) => void;

  /** 목록 맨 위 제목 */
  workspaceName: string;
  workspaceNameAt: number;
  setWorkspaceName: (name: string, at?: number) => void;

  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
}

const now = () => Date.now();

/**
 * 맵의 "대표" 메인 카드 (가장 먼저 만든 루트). 이 카드의 글자가 곧 맵 제목이고 지울 수 없다.
 * 나머지 루트는 사용자가 따로 추가한 메인 카드다.
 */
export function mainRootId(nodes: MindNode[], mapId: string): string | null {
  let best: MindNode | null = null;
  for (const n of nodes) {
    if (n.mapId !== mapId || n.parentId !== null || n.deletedAt) continue;
    if (!best || n.order < best.order || (n.order === best.order && n.id < best.id)) best = n;
  }
  return best?.id ?? null;
}

/**
 * 자동 정렬 직전에, 화면에 보이는 위→아래 순서대로 형제 순서(order)를 다시 매긴다.
 * 카드를 형제들 사이로 끌어다 놓고 정렬하면 그 자리에 끼워 들어간다.
 * parentIds: 순서를 다시 매길 부모들. 보이지 않는 형제가 섞인 부모는 건드리지 않는다.
 */
function reorderByScreen(nodes: MindNode[], parentIds: Set<string>, t: number): MindNode[] {
  const centers = currentCenters();
  if (!centers.size) return nodes;
  const newOrder = new Map<string, number>();
  const groups = new Map<string, MindNode[]>();
  for (const n of nodes) {
    if (n.deletedAt || !n.parentId || !parentIds.has(n.parentId)) continue;
    const g = groups.get(n.parentId) ?? [];
    g.push(n);
    groups.set(n.parentId, g);
  }
  for (const sibs of groups.values()) {
    if (sibs.length < 2 || sibs.some((n) => !centers.has(n.id))) continue;
    const sorted = [...sibs].sort(
      (a, b) => centers.get(a.id)! - centers.get(b.id)! || a.order - b.order,
    );
    sorted.forEach((n, i) => {
      if (n.order !== i) newOrder.set(n.id, i);
    });
  }
  if (!newOrder.size) return nodes;
  return nodes.map((n) =>
    newOrder.has(n.id) ? { ...n, order: newOrder.get(n.id)!, updatedAt: t } : n,
  );
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 영구 삭제된 행의 id. 동기화 모듈이 서버에서 지운 뒤 비운다.
 * soft delete와 달리 업서트로는 표현할 수 없어 따로 모은다.
 */
export const pendingPurge = {
  folders: new Set<string>(),
  maps: new Set<string>(),
  nodes: new Set<string>(),
};

/** 동기화 모듈이 등록하는 콜백. 로컬 저장이 끝날 때마다 호출된다. */
let onLocalChange: (() => void) | null = null;
export function setSyncHook(fn: (() => void) | null) {
  onLocalChange = fn;
}

function schedulePersist(get: () => MapState) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const { folders, maps, nodes } = get();
    void storage.saveFolders(folders);
    void storage.saveMaps(maps);
    void storage.saveNodes(nodes);
    onLocalChange?.();
  }, 300);
}

export const useMapStore = create<MapState>((set, get) => {
  const persist = () => schedulePersist(get);

  const touchMap = (mapId: string) =>
    set((s) => ({
      maps: s.maps.map((m) => (m.id === mapId ? { ...m, updatedAt: now() } : m)),
    }));

  return {
    folders: [],
    maps: [],
    nodes: [],
    currentMapId: null,
    selectedNodeId: null,
    editingNodeId: null,
    editingInitial: null,
    barOpen: false,
    loaded: false,
    panel: "map",
    workspaceName: localStorage.getItem(NAME_KEY) || DEFAULT_WORKSPACE_NAME,
    workspaceNameAt: Number(localStorage.getItem(NAME_AT_KEY) || 0),
    theme: (localStorage.getItem(THEME_KEY) as ThemeId) || DEFAULT_THEME,

    async load() {
      if (get().loaded) return; // 두 번 불려도 이미 있는 상태를 덮어쓰지 않는다
      const { folders, maps, nodes } = await storage.loadAll();
      const live = maps.filter((m) => !m.deletedAt);
      // 새로고침해도 보던 맵이 그대로 열리게
      const saved = localStorage.getItem(CURRENT_KEY);
      set({
        folders,
        maps,
        nodes,
        currentMapId: live.find((m) => m.id === saved)?.id ?? live[0]?.id ?? null,
        loaded: true,
      });
      // 옛 형식이 보정됐을 수 있으므로 캐시를 한 번 갱신해 둔다
      void storage.saveNodes(nodes);
    },

    createMap(title = "새 마인드맵", folderId = null) {
      const mapId = nanoid();
      const t = now();
      // 같은 자리(폴더 안이면 그 폴더) 맨 위로
      const minOrder = get()
        .maps.filter((x) => x.folderId === folderId)
        .reduce((m, x) => Math.min(m, x.order), 0);
      const map: MindMap = {
        id: mapId,
        title,
        folderId,
        order: minOrder - 1,
        createdAt: t,
        updatedAt: t,
        deletedAt: null,
      };
      const root: MindNode = {
        id: nanoid(),
        mapId,
        parentId: null,
        text: title,
        order: 0,
        collapsed: false,
        color: null,
        bg: null,
        bold: false,
        x: null,
        y: null,
        updatedAt: t,
        deletedAt: null,
      };
      set((s) => ({
        // 접힌 폴더에 넣으면 안 보이므로 펼쳐 준다
        folders: s.folders.map((f) =>
          f.id === folderId && f.collapsed ? { ...f, collapsed: false, updatedAt: t } : f,
        ),
        maps: [...s.maps, map],
        nodes: [...s.nodes, root],
        currentMapId: mapId,
        selectedNodeId: root.id,
        editingNodeId: null,
      }));
      persist();
    },

    createFolder(name = "새 폴더") {
      const t = now();
      const minOrder = get().folders.reduce((m, f) => Math.min(m, f.order), 0);
      const folder: MindFolder = {
        id: nanoid(),
        name,
        order: minOrder - 1,
        collapsed: false,
        createdAt: t,
        updatedAt: t,
        deletedAt: null,
      };
      set((s) => ({ folders: [...s.folders, folder] }));
      persist();
    },

    renameFolder(id, name) {
      set((s) => ({
        folders: s.folders.map((f) => (f.id === id ? { ...f, name, updatedAt: now() } : f)),
      }));
      persist();
    },

    deleteFolder(id) {
      // 폴더만 없애고 안의 맵은 밖으로 꺼낸다 (맵이 같이 사라지면 놀란다)
      const t = now();
      set((s) => ({
        folders: s.folders.map((f) => (f.id === id ? { ...f, deletedAt: t, updatedAt: t } : f)),
        maps: s.maps.map((m) => (m.folderId === id ? { ...m, folderId: null, updatedAt: t } : m)),
      }));
      persist();
    },

    toggleFolder(id) {
      set((s) => ({
        folders: s.folders.map((f) =>
          f.id === id ? { ...f, collapsed: !f.collapsed, updatedAt: now() } : f,
        ),
      }));
      persist();
    },

    moveMapToFolder(mapId, folderId, beforeMapId) {
      const t = now();
      const { maps } = get();
      const target = maps.find((m) => m.id === mapId);
      if (!target) return;
      const siblings = maps
        .filter((m) => !m.deletedAt && m.folderId === folderId && m.id !== mapId)
        .sort((a, b) => a.order - b.order || b.updatedAt - a.updatedAt);
      const at = beforeMapId ? siblings.findIndex((m) => m.id === beforeMapId) : -1;
      const ordered = [...siblings];
      ordered.splice(at === -1 ? ordered.length : at, 0, target);
      const rank = new Map(ordered.map((m, i) => [m.id, i]));
      set((s) => ({
        maps: s.maps.map((m) => {
          const r = rank.get(m.id);
          if (r === undefined) return m;
          const fid = m.id === mapId ? folderId : m.folderId;
          if (m.order === r && m.folderId === fid) return m;
          return { ...m, folderId: fid, order: r, updatedAt: t };
        }),
      }));
      persist();
    },

    reorderFolders(orderedIds) {
      const t = now();
      const rank = new Map(orderedIds.map((id, i) => [id, i]));
      set((s) => ({
        folders: s.folders.map((f) => {
          const r = rank.get(f.id);
          return r === undefined || f.order === r ? f : { ...f, order: r, updatedAt: t };
        }),
      }));
      persist();
    },

    deleteMap(id) {
      const t = now();
      set((s) => {
        const maps = s.maps.map((m) => (m.id === id ? { ...m, deletedAt: t } : m));
        const live = maps.filter((m) => !m.deletedAt);
        return {
          maps,
          nodes: s.nodes.map((n) => (n.mapId === id ? { ...n, deletedAt: t } : n)),
          currentMapId: s.currentMapId === id ? (live[0]?.id ?? null) : s.currentMapId,
          selectedNodeId: null,
          editingNodeId: null,
        };
      });
      persist();
    },

    renameMap(id, title) {
      const t = now();
      const mainId = mainRootId(get().nodes, id);
      set((s) => ({
        maps: s.maps.map((m) => (m.id === id ? { ...m, title, updatedAt: t } : m)),
        // 제목은 곧 루트 카드의 글자다. 목록에서 고쳐도 캔버스와 어긋나지 않게 같이 바꾼다.
        nodes: s.nodes.map((n) =>
          n.id === mainId ? { ...n, text: title, updatedAt: t }
            : n,
        ),
      }));
      persist();
    },

    reorderMaps(orderedIds) {
      const t = now();
      const rank = new Map(orderedIds.map((id, i) => [id, i]));
      set((s) => ({
        maps: s.maps.map((m) => {
          const r = rank.get(m.id);
          return r === undefined || m.order === r ? m : { ...m, order: r, updatedAt: t };
        }),
      }));
      persist();
    },

    selectMap(id) {
      set({ currentMapId: id, selectedNodeId: null, editingNodeId: null });
    },

    selectNode(id, opts) {
      set({ selectedNodeId: id, barOpen: id !== null && (opts?.showBar ?? false) });
    },

    startEditing(id, initialText) {
      set({
        editingNodeId: id,
        editingInitial: initialText ?? null,
        selectedNodeId: id ?? get().selectedNodeId,
        barOpen: false,
      });
    },

    updateNodeText(id, text) {
      const node = get().nodes.find((n) => n.id === id);
      if (!node) return;
      set((s) => ({
        nodes: s.nodes.map((n) => (n.id === id ? { ...n, text, updatedAt: now() } : n)),
      }));
      // 루트 노드 텍스트는 맵 제목과 동기화
      if (node.parentId === null && mainRootId(get().nodes, node.mapId) === id)
        get().renameMap(node.mapId, text);
      touchMap(node.mapId);
      persist();
    },

    addChild(parentId) {
      const parent = get().nodes.find((n) => n.id === parentId);
      if (!parent) return "";
      const siblings = get().nodes.filter((n) => n.parentId === parentId && !n.deletedAt);
      const node: MindNode = {
        id: nanoid(),
        mapId: parent.mapId,
        parentId,
        text: "",
        order: siblings.length,
        collapsed: false,
        color: null,
        bg: null,
        bold: false,
        x: null,
        y: null,
        updatedAt: now(),
        deletedAt: null,
      };
      set((s) => ({
        nodes: [
          ...s.nodes.map((n) => (n.id === parentId ? { ...n, collapsed: false } : n)),
          node,
        ],
        selectedNodeId: node.id,
        editingNodeId: node.id,
        editingInitial: null,
        barOpen: false,
      }));
      touchMap(parent.mapId);
      persist();
      return node.id;
    },

    addRoot(mapId, x, y) {
      const roots = get().nodes.filter(
        (n) => n.mapId === mapId && n.parentId === null && !n.deletedAt,
      );
      const node: MindNode = {
        id: nanoid(),
        mapId,
        parentId: null,
        text: "",
        order: roots.reduce((m, r) => Math.max(m, r.order), 0) + 1,
        collapsed: false,
        color: null,
        bg: null,
        bold: false,
        x: x === undefined ? null : Math.round(x),
        y: y === undefined ? null : Math.round(y),
        updatedAt: now(),
        deletedAt: null,
      };
      set((s) => ({
        nodes: [...s.nodes, node],
        selectedNodeId: node.id,
        editingNodeId: node.id,
        editingInitial: null,
        barOpen: false,
      }));
      touchMap(mapId);
      persist();
      return node.id;
    },

    addSibling(nodeId) {
      const node = get().nodes.find((n) => n.id === nodeId);
      if (!node || node.parentId === null) return null; // 루트는 형제 없음
      const siblings = get()
        .nodes.filter((n) => n.parentId === node.parentId && !n.deletedAt)
        .sort((a, b) => a.order - b.order);
      const idx = siblings.findIndex((s) => s.id === nodeId);
      const newNode: MindNode = {
        id: nanoid(),
        mapId: node.mapId,
        parentId: node.parentId,
        text: "",
        order: idx + 1,
        collapsed: false,
        color: null,
        bg: null,
        bold: false,
        x: null,
        y: null,
        updatedAt: now(),
        deletedAt: null,
      };
      const t = now();
      set((s) => ({
        nodes: [
          ...s.nodes.map((n) =>
            n.parentId === node.parentId && !n.deletedAt && n.order > idx
              ? { ...n, order: n.order + 1, updatedAt: t }
              : n,
          ),
          newNode,
        ],
        selectedNodeId: newNode.id,
        editingNodeId: newNode.id,
        editingInitial: null,
        barOpen: false,
      }));
      touchMap(node.mapId);
      persist();
      return newNode.id;
    },

    deleteNode(id) {
      const { nodes } = get();
      const target = nodes.find((n) => n.id === id);
      if (!target) return;
      // 대표 메인 카드는 삭제 불가 (맵 제목). 따로 추가한 메인 카드는 지울 수 있다.
      if (target.parentId === null && mainRootId(nodes, target.mapId) === id) return;
      const toDelete = new Set<string>();
      const walk = (nid: string) => {
        toDelete.add(nid);
        nodes.filter((n) => n.parentId === nid).forEach((c) => walk(c.id));
      };
      walk(id);
      const t = now();
      set((s) => ({
        nodes: s.nodes.map((n) => (toDelete.has(n.id) ? { ...n, deletedAt: t, updatedAt: t } : n)),
        selectedNodeId: target.parentId,
        editingNodeId: null,
        barOpen: false,
      }));
      touchMap(target.mapId);
      persist();
    },

    toggleCollapse(id) {
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === id ? { ...n, collapsed: !n.collapsed, updatedAt: now() } : n,
        ),
      }));
      persist();
    },

    moveNode(id, newParentId) {
      const { nodes } = get();
      const node = nodes.find((n) => n.id === id);
      if (!node || node.parentId === null || id === newParentId) return;
      // 자기 자손 밑으로는 이동 불가
      let cur: MindNode | undefined = nodes.find((n) => n.id === newParentId);
      while (cur) {
        if (cur.id === id) return;
        cur = cur.parentId ? nodes.find((n) => n.id === cur!.parentId) : undefined;
      }
      const siblings = nodes.filter((n) => n.parentId === newParentId && !n.deletedAt);
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === id
            ? {
                ...n,
                parentId: newParentId,
                order: siblings.length,
                x: null,
                y: null,
                updatedAt: now(),
              }
            : n,
        ),
      }));
      touchMap(node.mapId);
      persist();
    },

    setNodePosition(id, x, y) {
      set((s) => ({
        nodes: s.nodes.map((n) =>
          n.id === id ? { ...n, x: Math.round(x), y: Math.round(y), updatedAt: now() } : n,
        ),
      }));
      persist();
    },

    setNodeStyle(id, style) {
      const node = get().nodes.find((n) => n.id === id);
      if (!node) return;
      set((s) => ({
        nodes: s.nodes.map((n) => (n.id === id ? { ...n, ...style, updatedAt: now() } : n)),
      }));
      touchMap(node.mapId);
      persist();
    },

    arrangeChildren(id) {
      const all = get().nodes;
      const ids = new Set<string>();
      let frontier = [id];
      while (frontier.length) {
        const next: string[] = [];
        for (const n of all) {
          if (!n.deletedAt && n.parentId && frontier.includes(n.parentId) && !ids.has(n.id)) {
            ids.add(n.id);
            next.push(n.id);
          }
        }
        frontier = next;
      }
      if (!ids.size) return;
      const t = now();
      const parents = new Set([id, ...ids]);
      set((s) => ({
        nodes: reorderByScreen(s.nodes, parents, t).map((n) =>
          ids.has(n.id) && (n.x !== null || n.y !== null)
            ? { ...n, x: null, y: null, updatedAt: t }
            : n,
        ),
      }));
      persist();
    },

    resetPositions(mapId) {
      const t = now();
      const parents = new Set(
        get().nodes.filter((n) => n.mapId === mapId && !n.deletedAt).map((n) => n.id),
      );
      set((s) => ({
        nodes: reorderByScreen(s.nodes, parents, t).map((n) =>
          n.mapId === mapId && (n.x !== null || n.y !== null)
            ? { ...n, x: null, y: null, updatedAt: t }
            : n,
        ),
      }));
      persist();
    },

    mergeRemote(remoteFolders, remoteMaps, remoteNodes) {
      set((s) => {
        const folders = [...s.folders];
        const folderIdx = new Map(folders.map((f, i) => [f.id, i]));
        for (const r of remoteFolders) {
          const i = folderIdx.get(r.id);
          if (i === undefined) folders.push(r);
          else if (r.updatedAt > folders[i].updatedAt) folders[i] = r;
        }
        const maps = [...s.maps];
        const nodes = [...s.nodes];
        const mapIdx = new Map(maps.map((m, i) => [m.id, i]));
        const nodeIdx = new Map(nodes.map((n, i) => [n.id, i]));

        for (const r of remoteMaps) {
          const i = mapIdx.get(r.id);
          if (i === undefined) maps.push(r);
          else if (r.updatedAt > maps[i].updatedAt) maps[i] = r;
        }
        for (const r of remoteNodes) {
          const i = nodeIdx.get(r.id);
          if (i === undefined) nodes.push(r);
          else if (r.updatedAt > nodes[i].updatedAt) nodes[i] = r;
        }

        const live = maps.filter((m) => !m.deletedAt);
        const stillThere = live.some((m) => m.id === s.currentMapId);
        const saved = localStorage.getItem(CURRENT_KEY);
        return {
          folders,
          maps,
          nodes,
          currentMapId: stillThere
            ? s.currentMapId
            : (live.find((m) => m.id === saved)?.id ?? live[0]?.id ?? null),
        };
      });
      // 서버에서 온 내용도 로컬 캐시에 남긴다 (오프라인 대비)
      const { folders, maps, nodes } = get();
      void storage.saveFolders(folders);
      void storage.saveMaps(maps);
      void storage.saveNodes(nodes);
    },

    ensureFirstMap() {
      if (get().maps.some((m) => !m.deletedAt)) return;
      get().createMap("내 첫 마인드맵");
    },

    clearLocal() {
      set({
        folders: [],
        maps: [],
        nodes: [],
        currentMapId: null,
        selectedNodeId: null,
        editingNodeId: null,
      });
      void storage.saveFolders([]);
      void storage.saveMaps([]);
      void storage.saveNodes([]);
    },

    setPanel(panel) {
      set({ panel });
    },

    restoreMap(id) {
      const map = get().maps.find((m) => m.id === id);
      if (!map || map.deletedAt === null) return;
      const at = map.deletedAt;
      const t = now();
      set((s) => ({
        maps: s.maps.map((m) => (m.id === id ? { ...m, deletedAt: null, updatedAt: t } : m)),
        // 맵과 같이 지워진 카드만 되살린다 (그 전에 따로 지운 카드는 휴지통에 남는다)
        nodes: s.nodes.map((n) =>
          n.mapId === id && n.deletedAt === at ? { ...n, deletedAt: null, updatedAt: t } : n,
        ),
        currentMapId: id,
      }));
      persist();
    },

    restoreNode(id) {
      const node = get().nodes.find((n) => n.id === id);
      if (!node || node.deletedAt === null) return;
      const at = node.deletedAt;
      const t = now();
      // 함께 지워진 자손만 되살린다
      const ids = new Set<string>([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const n of get().nodes) {
          if (!ids.has(n.id) && n.parentId && ids.has(n.parentId) && n.deletedAt === at) {
            ids.add(n.id);
            grew = true;
          }
        }
      }
      set((s) => ({
        nodes: s.nodes.map((n) =>
          ids.has(n.id) ? { ...n, deletedAt: null, updatedAt: t } : n,
        ),
        currentMapId: node.mapId,
        selectedNodeId: id,
        barOpen: false,
      }));
      touchMap(node.mapId);
      persist();
    },

    purgeMap(id) {
      const nodeIds = get()
        .nodes.filter((n) => n.mapId === id)
        .map((n) => n.id);
      pendingPurge.maps.add(id);
      nodeIds.forEach((n) => pendingPurge.nodes.add(n));
      set((s) => ({
        maps: s.maps.filter((m) => m.id !== id),
        nodes: s.nodes.filter((n) => n.mapId !== id),
      }));
      persist();
    },

    purgeNode(id) {
      const all = get().nodes;
      const ids = new Set<string>([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const n of all) {
          if (!ids.has(n.id) && n.parentId && ids.has(n.parentId)) {
            ids.add(n.id);
            grew = true;
          }
        }
      }
      ids.forEach((n) => pendingPurge.nodes.add(n));
      set((s) => ({ nodes: s.nodes.filter((n) => !ids.has(n.id)) }));
      persist();
    },

    emptyTrash() {
      const { folders, maps, nodes } = get();
      const deadFolders = folders.filter((f) => f.deletedAt !== null).map((f) => f.id);
      deadFolders.forEach((id) => pendingPurge.folders.add(id));
      const deadMaps = maps.filter((m) => m.deletedAt !== null).map((m) => m.id);
      const deadMapSet = new Set(deadMaps);
      const deadNodes = nodes
        .filter((n) => n.deletedAt !== null || deadMapSet.has(n.mapId))
        .map((n) => n.id);
      if (!deadMaps.length && !deadNodes.length && !deadFolders.length) return;
      deadMaps.forEach((id) => pendingPurge.maps.add(id));
      deadNodes.forEach((id) => pendingPurge.nodes.add(id));
      const deadNodeSet = new Set(deadNodes);
      const deadFolderSet = new Set(deadFolders);
      set((s) => ({
        folders: s.folders.filter((f) => !deadFolderSet.has(f.id)),
        maps: s.maps.filter((m) => !deadMapSet.has(m.id)),
        nodes: s.nodes.filter((n) => !deadNodeSet.has(n.id)),
      }));
      persist();
    },

    removeLocal(folderIds, mapIds, nodeIds) {
      if (!folderIds.length && !mapIds.length && !nodeIds.length) return;
      const f = new Set(folderIds);
      const m = new Set(mapIds);
      const n = new Set(nodeIds);
      set((s) => ({
        folders: s.folders.filter((x) => !f.has(x.id)),
        maps: s.maps
          .filter((x) => !m.has(x.id))
          .map((x) => (x.folderId && f.has(x.folderId) ? { ...x, folderId: null } : x)),
        nodes: s.nodes.filter((x) => !n.has(x.id) && !m.has(x.mapId)),
      }));
      const { folders, maps, nodes } = get();
      void storage.saveFolders(folders);
      void storage.saveMaps(maps);
      void storage.saveNodes(nodes);
    },

    setWorkspaceName(name, at = now()) {
      localStorage.setItem(NAME_KEY, name);
      localStorage.setItem(NAME_AT_KEY, String(at));
      set({ workspaceName: name, workspaceNameAt: at });
      onLocalChange?.();
    },

    setTheme(theme) {
      localStorage.setItem(THEME_KEY, theme);
      set({ theme });
    },
  };
});

/** 보고 있던 맵을 기억해 둔다 (어느 경로로 바뀌든 한 곳에서 처리) */
let lastCurrent: string | null = null;
useMapStore.subscribe((s) => {
  if (s.currentMapId === lastCurrent) return;
  lastCurrent = s.currentMapId;
  if (s.currentMapId) localStorage.setItem(CURRENT_KEY, s.currentMapId);
  else localStorage.removeItem(CURRENT_KEY);
});
