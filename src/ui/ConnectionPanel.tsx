// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

import { t } from "../i18n";
import type { Device, SerialPort } from "../devices";
import { deviceCaption } from "../device-target";
import type { EspState } from "./StatusBar";
import type { PortPair } from "../usb-discovery";
import { withKeys } from "../shortcuts";
import { Icon } from "./icons";

const espBadge: Record<EspState, [string, string]> = {
  ok: ["ok", "Am gewählten Port erkannt"],
  wrong: ["danger", "Am Port steckt ein anderer ESP"],
  missing: ["warn", "Nicht angeschlossen"],
  switch: ["warn", "An einem anderen Port erkannt"],
  none: ["muted", "Kein fester ESP"],
};

/** Left side panel: USB port, the ESP that belongs to the sketch, and connect/monitor buttons. */
export function ConnectionPanel({
  ports, pairs, portAddress, setPortAddress, deviceAt, busy, usbActive, toggleUsb, refreshPorts, assignPort,
  sketchOpen, devices, inventoryLoaded, assigned, setAssigned, espState, warnings, boardName, openBoards, monitorOpen, toggleMonitor,
}: {
  ports: SerialPort[]; pairs: PortPair[]; portAddress: string; setPortAddress: (address: string) => void; deviceAt: (port: SerialPort) => Device | undefined;
  busy: boolean; usbActive: boolean; toggleUsb: () => void; refreshPorts: () => void; assignPort: () => void;
  sketchOpen: boolean; devices: Device[]; inventoryLoaded: boolean; assigned?: string; setAssigned: (uid?: string) => void;
  espState: EspState; warnings: string[]; boardName: string; openBoards: () => void; monitorOpen: boolean; toggleMonitor: () => void;
}) {
  const assignedDevice = devices.find(device => device.uid === assigned);
  const [tone, text] = espBadge[assigned ? espState : "none"];
  const pair = pairs.find(({ monitor, flash }) => monitor.address === portAddress || flash.address === portAddress) ?? (portAddress ? undefined : pairs[0]);
  const role = (address: string) => pairs.some(({ monitor }) => monitor.address === address) ? ` · ${t("Monitor")}`
    : pairs.some(({ flash }) => flash.address === address) ? ` · ${t("Flashen")}` : "";
  return <aside id="connection-panel" className="side-panel" aria-label={t("Verbindung")}>
    <div className="side-head"><h2>{t("Verbindung")}</h2></div>
    <section className="side-section">
      <label className="field">
        <span className="field-label">{t("USB-Port")}</span>
        <div className="input-row">
          <select aria-label={t("USB-Port")} value={portAddress} disabled={busy || usbActive || !ports.length} onChange={event => setPortAddress(event.target.value)}>
            <option value="">{ports.length ? t("Port wählen") : t("Kein Port gefunden")}</option>
            {ports.map(entry => {
              const device = deviceAt(entry);
              return <option key={entry.address} value={entry.address}>
                {device ? `${entry.address} · ${device.name}` : entry.protocol_label.includes("USB") ? `${entry.address} · USB` : entry.address}{role(entry.address)}
              </option>;
            })}
          </select>
          <button className="icon-btn" disabled={busy || usbActive} title={t("Ports neu suchen")} aria-label={t("Ports neu suchen")} onClick={refreshPorts}>
            <Icon name="refresh" size={16} />
          </button>
        </div>
      </label>
      {pair && <div className="port-pair" role="group" aria-label={t("Ein Board mit zwei Anschlüssen")}>
        <span className="field-label" title={pair.registered ? t("Beide Anschlüsse gehören zum selben registrierten Gerät")
          : t("Erkannt, weil beide am selben USB-Hub hängen. An einem externen Hub können es auch zwei Boards sein.")}>{t("Ein Board mit zwei Anschlüssen")}</span>
        {([["terminal", pair.monitor, "Serieller Monitor"], ["upload", pair.flash, "Flashen"]] as const).map(([icon, entry, label]) =>
          <button key={entry.address} aria-pressed={entry.address === portAddress} disabled={busy || usbActive} onClick={() => setPortAddress(entry.address)}>
            <Icon name={icon} size={16} /><span>{t(label)}</span><small>{entry.address}</small>
          </button>)}
      </div>}
      <div className="button-row">
        <button className={usbActive ? "danger" : "primary"} disabled={busy || (!portAddress && !usbActive)} onClick={toggleUsb}>
          <Icon name="link" size={16} />{usbActive ? t("Trennen") : t("Verbinden")}
        </button>
        <button aria-pressed={monitorOpen} title={withKeys(t("Serieller Monitor"), "monitor")} onClick={toggleMonitor}>
          <Icon name="terminal" size={16} />{t("Monitor")}
        </button>
      </div>
    </section>
    <section className="side-section">
      <span className="field-label">Sketch</span>
      <button className="link-card" onClick={openBoards} title={t("Board für diesen Sketch wählen")}>
        <Icon name="boards" size={16} /><span>{t(boardName)}</span>
      </button>
      <label className="field">
        <span className="field-label">{t("Zugeordneter ESP")}</span>
        <select aria-label={t("Zugeordneter ESP")} value={assigned ?? ""} disabled={busy || !sketchOpen || !inventoryLoaded}
          title={!sketchOpen ? t("Öffne zuerst einen Sketch") : t("Dieser ESP gehört fest zum geöffneten Sketch")}
          onChange={event => setAssigned(event.target.value || undefined)}>
          <option value="">{t("Kein fester ESP")}</option>
          {devices.map(device => <option key={device.uid} value={device.uid}>{deviceCaption(device)}</option>)}
          {assigned && !assignedDevice && <option value={assigned}>{t("Unbekanntes Gerät")}</option>}
        </select>
      </label>
      {sketchOpen && <div className="esp-state" data-tone={tone}>
        <span className="status-dot" aria-hidden="true" />{t(text)}
      </div>}
      <button disabled={busy || usbActive || !portAddress} onClick={assignPort}>
        <Icon name="devices" size={16} />{t("Gerät am Port zuordnen")}
      </button>
    </section>
    {warnings.length > 0 && <section className="side-section">
      {warnings.map(warning => <p key={warning} className="callout warn" role="status"><Icon name="alert" size={15} />{warning}</p>)}
    </section>}
  </aside>;
}
