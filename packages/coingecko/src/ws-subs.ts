/**
 * Ref-counted subscription registry for CoinGecko WebSocket channels (`C1`, `G1`, `G2`, `G4`).
 */
import {
  type CgWsChannel,
  type CgWsEvent,
  eventMatchKeys,
  wsChannelUpdateCmd,
  wsSubscribeCmd,
  wsUnsubscribeCmd,
} from "./ws-parse";

const CHANNELS: readonly CgWsChannel[] = ["C1", "G1", "G2", "G4"];

export type WsSendFn = (frame: string) => boolean | undefined;

export interface WsSubsRegistry {
  add(
    channel: CgWsChannel,
    rawKey: string,
    listener: (event: CgWsEvent) => void,
    send: WsSendFn,
  ): () => void;
  replay(send: WsSendFn): void;
  onConfirm(channel: CgWsChannel, send: WsSendFn): void;
  reset(): void;
  dispatch(event: CgWsEvent): void;
  counts(): Readonly<Record<CgWsChannel, number>>;
}

export function createWsSubs(): WsSubsRegistry {
  const refs: Record<CgWsChannel, Map<string, number>> = {
    C1: new Map(),
    G1: new Map(),
    G2: new Map(),
    G4: new Map(),
  };
  const listeners: Record<CgWsChannel, Map<string, Set<(event: CgWsEvent) => void>>> = {
    C1: new Map(),
    G1: new Map(),
    G2: new Map(),
    G4: new Map(),
  };
  const subscribed = new Set<CgWsChannel>();
  const confirmed = new Set<CgWsChannel>();

  return {
    add(channel, rawKey, listener, send) {
      const key = rawKey.trim();
      if (key === "") return () => undefined;
      const chRefs = refs[channel];
      const chListeners = listeners[channel];
      const prevCount = chRefs.get(key) ?? 0;
      chRefs.set(key, prevCount + 1);
      let set = chListeners.get(key);
      if (set === undefined) {
        set = new Set();
        chListeners.set(key, set);
      }
      set.add(listener);

      if (prevCount === 0) {
        if (!subscribed.has(channel)) {
          if (send(wsSubscribeCmd(channel)) !== false) subscribed.add(channel);
        } else if (confirmed.has(channel)) {
          send(wsChannelUpdateCmd(channel, [...chRefs.keys()]));
        }
      }

      let active = true;
      return () => {
        if (!active) return;
        active = false;
        const target = chListeners.get(key);
        target?.delete(listener);
        if (target?.size === 0) chListeners.delete(key);
        const next = (chRefs.get(key) ?? 1) - 1;
        if (next > 0) {
          chRefs.set(key, next);
          return;
        }
        chRefs.delete(key);
        if (chRefs.size === 0) {
          subscribed.delete(channel);
          confirmed.delete(channel);
          send(wsUnsubscribeCmd(channel));
        } else if (confirmed.has(channel)) {
          send(wsChannelUpdateCmd(channel, [...chRefs.keys()]));
        }
      };
    },
    replay(send) {
      subscribed.clear();
      confirmed.clear();
      for (const ch of CHANNELS) {
        if (refs[ch].size === 0) continue;
        if (send(wsSubscribeCmd(ch)) !== false) subscribed.add(ch);
      }
    },
    onConfirm(channel, send) {
      if (refs[channel].size === 0) {
        subscribed.delete(channel);
        confirmed.delete(channel);
        send(wsUnsubscribeCmd(channel));
        return;
      }
      subscribed.add(channel);
      confirmed.add(channel);
      send(wsChannelUpdateCmd(channel, [...refs[channel].keys()]));
    },
    reset() {
      subscribed.clear();
      confirmed.clear();
    },
    dispatch(event) {
      const chMap = listeners[event.channel];
      for (const key of eventMatchKeys(event)) {
        const set = chMap.get(key);
        if (set === undefined) continue;
        for (const fn of set) {
          try {
            fn(event);
          } catch {
            // Isolate listener errors from the socket loop.
          }
        }
      }
    },
    counts: () => ({
      C1: refs.C1.size,
      G1: refs.G1.size,
      G2: refs.G2.size,
      G4: refs.G4.size,
    }),
  };
}
