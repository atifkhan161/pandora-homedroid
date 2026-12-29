// Bottom sheet for inspecting an active torrent: metadata, copy magnet,
// individual file download/skip priority toggles, and delete confirmation.
import { api } from "../api.js";
import { formatBytes } from "../format.js";
import { iconElement } from "../icons.js";
import { createBottomSheet } from "./bottom-sheet.js";
import { createListSkeleton } from "./skeleton.js";
import { haptic } from "./haptics.js";
import { showToast } from "./toast.js";

function metaRow(label, value) {
  const row = document.createElement("div");
  row.className = "td-meta__row";
  const k = document.createElement("span");
  k.className = "td-meta__label text-muted";
  k.textContent = label;
  const v = document.createElement("span");
  v.className = "td-meta__value";
  v.textContent = value;
  row.append(k, v);
  return row;
}

export function createTorrentDetailSheet({ signal, onDeleted, formatEta } = {}) {
  let currentRow = null;
  let destroyed = false;
  let filesGen = 0;

  const sheet = createBottomSheet({
    title: "Torrent Details",
    snapPoints: ["full"],
    className: "torrent-detail-sheet",
  });

  function renderContent(row) {
    const wrap = document.createElement("div");
    wrap.className = "td-sheet";

    const name = document.createElement("p");
    name.className = "td-sheet__name";
    name.textContent = row.name || "Unnamed torrent";
    wrap.append(name);

    const meta = document.createElement("div");
    meta.className = "td-meta";
    const ratio = Number.isFinite(Number(row.ratio))
      ? Number(row.ratio).toFixed(2)
      : "0.00";
    const etaText =
      typeof formatEta === "function" ? formatEta(row.eta) : String(row.eta ?? "∞");
    meta.append(
      metaRow("Size", formatBytes(row.size)),
      metaRow("Ratio", ratio),
      metaRow("ETA", etaText),
      metaRow("Save path", row.savePath || "Default"),
      metaRow("Tracker", row.tracker || "—"),
    );
    wrap.append(meta);

    if (row.magnetUri) {
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn btn--ghost td-copy-btn";
      const ic = iconElement("copy", { size: 18 });
      if (ic) copyBtn.append(ic);
      copyBtn.append(document.createTextNode("Copy magnet link"));
      copyBtn.addEventListener("click", async () => {
        haptic(6);
        try {
          await navigator.clipboard.writeText(row.magnetUri);
          showToast("Magnet link copied", { type: "success" });
        } catch {
          showToast("Clipboard unavailable — copy from qBittorrent UI.", {
            type: "error",
          });
        }
      });
      wrap.append(copyBtn);
    }

    // ---- Files list with download / skip priority toggle -------------------
    const filesSection = document.createElement("section");
    filesSection.className = "td-files";
    const filesHeading = document.createElement("h3");
    filesHeading.className = "detail-section-title";
    filesHeading.textContent = "Files";
    const filesHost = document.createElement("div");
    filesHost.className = "td-files__list";
    filesHost.append(createListSkeleton(2));
    filesSection.append(filesHeading, filesHost);
    wrap.append(filesSection);

    // ---- Delete section with confirmation ----------------------------------
    const danger = document.createElement("section");
    danger.className = "td-danger";

    const deleteTrigger = document.createElement("button");
    deleteTrigger.type = "button";
    deleteTrigger.className = "btn btn--ghost td-delete-trigger";
    const trashIcon = iconElement("trash-2", { size: 18 });
    if (trashIcon) deleteTrigger.append(trashIcon);
    deleteTrigger.append(document.createTextNode("Delete torrent"));

    const confirmBox = document.createElement("div");
    confirmBox.className = "td-delete-confirm";
    confirmBox.hidden = true;

    const filesToggleLabel = document.createElement("label");
    filesToggleLabel.className = "td-delete-check";
    const deleteFilesCheck = document.createElement("input");
    deleteFilesCheck.type = "checkbox";
    deleteFilesCheck.checked = false;
    filesToggleLabel.append(
      deleteFilesCheck,
      document.createTextNode("Also delete downloaded files"),
    );

    const confirmRow = document.createElement("div");
    confirmRow.className = "td-delete-confirm__actions";
    const cancelDelete = document.createElement("button");
    cancelDelete.type = "button";
    cancelDelete.className = "btn btn--ghost";
    cancelDelete.textContent = "Cancel";
    const confirmDelete = document.createElement("button");
    confirmDelete.type = "button";
    confirmDelete.className = "btn td-delete-confirm__btn";
    confirmDelete.textContent = "Confirm delete";
    confirmRow.append(cancelDelete, confirmDelete);
    confirmBox.append(filesToggleLabel, confirmRow);

    deleteTrigger.addEventListener("click", () => {
      haptic(6);
      deleteTrigger.hidden = true;
      confirmBox.hidden = false;
    });
    cancelDelete.addEventListener("click", () => {
      haptic(6);
      deleteFilesCheck.checked = false;
      confirmBox.hidden = true;
      deleteTrigger.hidden = false;
    });
    confirmDelete.addEventListener("click", async () => {
      if (destroyed || confirmDelete.disabled) return;
      haptic(8);
      confirmDelete.disabled = true;
      confirmDelete.textContent = "Deleting…";
      const removeFiles = Boolean(deleteFilesCheck.checked);
      try {
        await api.qbtDeleteTorrent(row.hash, removeFiles, { signal });
        if (destroyed) return;
        showToast(
          removeFiles ? "Torrent and files deleted" : "Torrent removed",
          { type: "success" },
        );
        sheet.close();
        if (typeof onDeleted === "function") onDeleted(row.hash);
      } catch (err) {
        if (destroyed) return;
        confirmDelete.disabled = false;
        confirmDelete.textContent = "Confirm delete";
        showToast(err?.message || "Could not delete torrent", {
          type: "error",
        });
      }
    });

    danger.append(deleteTrigger, confirmBox);
    wrap.append(danger);

    sheet.setContent(wrap);
    void loadFiles(row.hash, filesHost);
  }

  async function loadFiles(hash, host) {
    const myGen = ++filesGen;
    try {
      const data = await api.qbtTorrentFiles(hash, { signal });
      if (destroyed || myGen !== filesGen) return;
      const files = Array.isArray(data?.files) ? data.files : [];
      if (files.length === 0) {
        const empty = document.createElement("p");
        empty.className = "text-muted td-files__empty";
        empty.textContent = "No files reported yet (waiting for metadata).";
        host.replaceChildren(empty);
        return;
      }
      const frag = document.createDocumentFragment();
      for (const file of files) {
        const item = document.createElement("div");
        item.className = "td-file-row";
        const info = document.createElement("div");
        info.className = "td-file-row__info";
        const fname = document.createElement("span");
        fname.className = "td-file-row__name";
        fname.textContent = file.name;
        const fmeta = document.createElement("span");
        fmeta.className = "td-file-row__meta text-muted";
        fmeta.textContent = `${formatBytes(file.size)} · ${Math.round((Number(file.progress) || 0) * 100)}%`;
        info.append(fname, fmeta);

        const toggle = document.createElement("button");
        toggle.type = "button";
        let skipped = Number(file.priority) === 0;
        const paint = () => {
          toggle.className = `btn btn--sm td-file-toggle${skipped ? " is-skipped" : ""}`;
          toggle.textContent = skipped ? "Skip" : "Get";
          toggle.setAttribute("aria-pressed", String(!skipped));
          toggle.setAttribute(
            "aria-label",
            `${skipped ? "Download" : "Skip"} ${file.name}`,
          );
        };
        paint();
        toggle.addEventListener("click", async () => {
          if (destroyed || toggle.disabled) return;
          const prev = skipped;
          skipped = !skipped;
          paint();
          toggle.disabled = true;
          haptic(6);
          try {
            await api.qbtSetFilePriority(hash, [file.index], skipped ? 0 : 1, {
              signal,
            });
            if (destroyed) return;
          } catch (err) {
            if (destroyed) return;
            skipped = prev;
            paint();
            showToast(err?.message || "Could not update file priority", {
              type: "error",
            });
          } finally {
            toggle.disabled = false;
          }
        });

        item.append(info, toggle);
        frag.append(item);
      }
      host.replaceChildren(frag);
    } catch (err) {
      if (destroyed || myGen !== filesGen) return;
      const msg = document.createElement("p");
      msg.className = "text-muted td-files__empty";
      msg.textContent = err?.message || "Could not load files.";
      host.replaceChildren(msg);
    }
  }

  return {
    open(row) {
      if (destroyed || !row?.hash) return;
      currentRow = row;
      sheet.setTitle("Torrent Details");
      renderContent(row);
      sheet.open();
    },
    close: () => sheet.close(),
    destroy() {
      destroyed = true;
      filesGen += 1;
      sheet.destroy();
    },
  };
}
