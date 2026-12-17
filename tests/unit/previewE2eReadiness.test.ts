import * as assert from 'assert';
import { EventEmitter } from 'events';
import http from 'http';
import { practiceGuideLayoutReady } from '../e2e/previewLayoutReadiness';
import { evaluatePreviewWebview } from '../e2e/screenshotCapture';

describe('Issue #223 Preview E2E readiness', () => {
  it('rejects stale viewport, grid, card and SVG measurements', () => {
    const observation = { viewportWidth: 400, panelWidth: 356, slotWidth: 89, grid: 16,
      cards: Array.from({ length: 4 }, () => ({ width: 89, svgWidth: 89, grid: 16 })) };
    assert.ok(practiceGuideLayoutReady(observation, 400, 16));
    assert.ok(!practiceGuideLayoutReady(observation, 600, 16));
    assert.ok(!practiceGuideLayoutReady(observation, 400, 8));
    assert.ok(!practiceGuideLayoutReady({ ...observation, slotWidth: 100 }, 400, 16));
    assert.ok(!practiceGuideLayoutReady({ ...observation,
      cards: [...observation.cards.slice(0, 3), { width: 89, svgWidth: 100, grid: 16 }] }, 400, 16));
  });

  async function simulateDisconnect(afterEvaluation: boolean): Promise<{ result?: unknown; error?: Error; evaluations: number; connections: number }> {
    const originalGet = http.get;
    const originalSocket = globalThis.WebSocket;
    const originalPort = process.env.GUITARDSL_E2E_CDP_PORT;
    let connections = 0;
    let evaluations = 0;
    class FakeSocket extends EventTarget {
      private readonly connection = ++connections;
      constructor(_url: string) {
        super();
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      send(raw: string): void {
        const command = JSON.parse(raw) as { id: number; method: string; params: { expression?: string } };
        queueMicrotask(() => {
          const userEvaluation = command.method === 'Runtime.evaluate' && command.params.expression === 'increment()';
          if (userEvaluation) evaluations++;
          if (this.connection === 2 && (afterEvaluation ? userEvaluation : command.method === 'Runtime.enable')) {
            this.close();
            return;
          }
          let result: Record<string, unknown> = {};
          if (command.method === 'Page.getFrameTree') result = { frameTree: { frame: { id: 'frame', name: 'active-frame' } } };
          if (command.method === 'Page.createIsolatedWorld') result = { executionContextId: 1 };
          if (command.method === 'Runtime.evaluate') result = {
            result: { value: userEvaluation ? 42 : JSON.stringify({ ready: true, uri: 'untitled:preview' }) }
          };
          this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id: command.id, result }) }));
        });
      }
      close(): void { this.dispatchEvent(new Event('close')); }
    }
    http.get = ((_options: unknown, callback: (response: EventEmitter) => void) => {
      const request = new EventEmitter() as EventEmitter & { setTimeout: () => unknown };
      request.setTimeout = () => request;
      const response = Object.assign(new EventEmitter(), { statusCode: 200 });
      queueMicrotask(() => {
        callback(response);
        response.emit('data', Buffer.from(JSON.stringify([{ type: 'iframe', title: 'Preview',
          url: 'vscode-webview://test/?extensionId=puchinya.vscode-guitar-dsl', webSocketDebuggerUrl: 'ws://test' }])));
        response.emit('end');
      });
      return request;
    }) as unknown as typeof http.get;
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
    process.env.GUITARDSL_E2E_CDP_PORT = '1234';
    try {
      const result = await evaluatePreviewWebview<number>('increment()');
      return { result, evaluations, connections };
    } catch (error) {
      return { error: error as Error, evaluations, connections };
    } finally {
      http.get = originalGet;
      globalThis.WebSocket = originalSocket;
      if (originalPort === undefined) delete process.env.GUITARDSL_E2E_CDP_PORT;
      else process.env.GUITARDSL_E2E_CDP_PORT = originalPort;
    }
  }

  it('re-discovers the same Preview after a pre-evaluation disconnect', async () => {
    const state = await simulateDisconnect(false);
    assert.ifError(state.error);
    assert.strictEqual(state.result, 42);
    assert.strictEqual(state.evaluations, 1);
    assert.strictEqual(state.connections, 4);
  });

  it('never replays an evaluation after it was sent', async () => {
    const state = await simulateDisconnect(true);
    assert.match(state.error?.message ?? '', /connection closed/);
    assert.strictEqual(state.evaluations, 1);
    assert.strictEqual(state.connections, 2);
  });
});
