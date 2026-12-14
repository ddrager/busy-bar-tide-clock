import { device } from "@shared/device";
import type { DisplayDrawParams } from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";

const APP = manifest.id;

export type Element = DisplayDrawParams["elements"][number];

/**
 * Sends a frame as the difference from the one on screen: changed elements are drawn, vanished
 * ones cleared. One frame is in flight at a time; a frame that arrives meanwhile is dropped, and
 * the next tick sends whatever is current by then.
 */
export class Screen {
  /** id → the element as last sent. */
  private sent: Record<string, string> = {};
  private busy = false;
  /** After a failed request the screen is in an unknown state and is wiped before the next frame. */
  private wipe = false;

  show(elements: Element[]): void {
    if (this.busy) return;

    const next: Record<string, string> = {};
    const changed: Element[] = [];
    for (const element of elements) {
      const text = JSON.stringify(element);
      next[element.id] = text;
      if (this.sent[element.id] !== text) changed.push(element);
    }

    const gone: string[] = [];
    for (const id in this.sent) {
      if (next[id] === undefined) gone.push(id);
    }

    if (changed.length === 0 && gone.length === 0) return;

    this.busy = true;
    this.send(changed, gone).then(
      () => {
        this.sent = next;
        this.busy = false;
      },
      (err: unknown) => {
        // Unknown what reached the screen: the next frame is sent whole, onto a cleared screen.
        this.sent = {};
        this.wipe = true;
        this.busy = false;
        console.error(`${APP}: draw failed: ${err instanceof Error ? err.message : String(err)}`);
      },
    );
  }

  private async send(changed: Element[], gone: string[]): Promise<void> {
    if (this.wipe) {
      await device.DisplayClear({ application_name: APP });
      this.wipe = false;
    } else if (gone.length > 0) {
      await device.DisplayClear({ application_name: APP, element_ids: gone });
    }
    if (changed.length > 0) {
      await device.DisplayDraw({ application_name: APP, priority: 50, elements: changed });
    }
  }
}
