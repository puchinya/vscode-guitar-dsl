import * as assert from 'assert';
import { EventEmitter } from 'events';
import http from 'http';
import { runInNewContext } from 'vm';
import { practiceGuideLayoutReady, waitForPracticeGuideLayout, type PracticeGuideLayoutObservation } from '../e2e/previewLayoutReadiness';
import { evaluatePreviewMainWorldWebview, evaluatePreviewWebview } from '../e2e/screenshotCapture';

describe('Issue #223 Preview E2E readiness', () => {
  it('rejects stale viewport, grid, card and SVG measurements', () => {
    const observation = { viewportWidth: 400, panelWidth: 356, slotWidth: 89, grid: 16,
      cards: Array.from({ length: 4 }, () => ({ width: 89, svgWidth: 89, grid: 16, measureMatches: true, visibleSymbols: 16 })) };
    assert.ok(practiceGuideLayoutReady(observation, 400, 16));
    assert.ok(!practiceGuideLayoutReady(observation, 600, 16));
    assert.ok(!practiceGuideLayoutReady(observation, 400, 8));
    assert.ok(!practiceGuideLayoutReady({ ...observation, slotWidth: 100 }, 400, 16));
    assert.ok(!practiceGuideLayoutReady({ ...observation,
      cards: [...observation.cards.slice(0, 3), { ...observation.cards[3], svgWidth: 100 }] }, 400, 16));
  });

  it('measures only after a delayed layout and its grid content are ready', async () => {
    let elapsed = 0;
    const read = async (): Promise<PracticeGuideLayoutObservation> => {
      const ready = elapsed >= 240;
      const width = ready ? 89 : 128;
      return { viewportWidth: 400, panelWidth: 356, slotWidth: width, grid: ready ? 16 : 8,
        cards: Array.from({ length: 4 }, () => ({ width, svgWidth: width, grid: ready ? 16 : 8,
          measureMatches: ready, visibleSymbols: ready ? 16 : 0 })) };
    };
    const measure = (observation: PracticeGuideLayoutObservation): void => {
      assert.strictEqual(observation.grid, 16);
      assert.ok(observation.cards.every(card => card.width === 89 && card.svgWidth === 89
        && card.measureMatches && card.visibleSymbols === 16));
    };
    // The old fixed 180ms wait measures the stale 128px / grid 8 layout.
    elapsed = 180;
    const stale = await read();
    assert.strictEqual(stale.cards[0].width, 128);
    assert.throws(() => measure(stale));
    elapsed = 0;
    await waitForPracticeGuideLayout(400, 16, read, async () => { elapsed += 50; });
    assert.strictEqual(elapsed, 250);
    measure(await read());
  });

  type Scenario = 'before' | 'after' | 'mismatch' | 'rediscovered-mismatch' | 'empty-close' | 'world-close' | 'send-throws' | 'main-world';
  async function simulate(scenario: Scenario): Promise<{
    result?: unknown; error?: Error; evaluations: number; submissions: number; connections: number; methods: string[]
  }> {
    const originalGet = http.get;
    const originalSocket = globalThis.WebSocket;
    const originalPort = process.env.GUITARDSL_E2E_CDP_PORT;
    let connections = 0;
    let evaluations = 0;
    let submissions = 0;
    const methods: string[] = [];
    const documentA = 'file:///A.gd';
    class FakeSocket extends EventTarget {
      private readonly connection = ++connections;
      readyState = 0;
      constructor(_url: string) {
        super();
        queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); });
      }
      send(raw: string): void {
        if (this.readyState !== 1) return;
        const command = JSON.parse(raw) as { id: number; method: string; params: { expression?: string; contextId?: number } };
        methods.push(command.method);
        if (scenario === 'send-throws' && command.method === 'Runtime.evaluate' && command.params.expression?.includes('increment()')) {
          submissions++;
          this.close();
          throw new Error('send failed after invocation');
        }
        queueMicrotask(() => {
          if (command.method === 'Runtime.enable') {
            for (const [id, isDefault] of [[2, true], [3, false]] as const) {
              this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
                method: 'Runtime.executionContextCreated', params: { context: { id, auxData: { frameId: 'frame', isDefault } } }
              }) }));
            }
          }
          const userEvaluation = command.method === 'Runtime.evaluate' && !!command.params.expression?.includes('increment()');
          if (userEvaluation) submissions++;
          if (this.connection === 2 && (((scenario === 'before' || scenario === 'rediscovered-mismatch')
            && command.method === 'Runtime.enable') || (scenario === 'after' && userEvaluation))) {
            this.close();
            return;
          }
          if (scenario === 'empty-close' && this.connection === 2 && command.method === 'Page.createIsolatedWorld') {
            this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
              id: command.id, error: { message: 'No frame for given id found' }
            }) }));
            setTimeout(() => this.close(), 1);
            return;
          }
          let result: Record<string, unknown> = {};
          if (command.method === 'Page.getFrameTree') result = { frameTree: { frame: { id: 'frame', name: 'active-frame' } } };
          if (command.method === 'Page.createIsolatedWorld') result = { executionContextId: 1 };
          if (command.method === 'Runtime.evaluate') {
            if (scenario === 'main-world' && userEvaluation && command.params.contextId !== 2) {
              this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id: command.id,
                error: { message: 'Expected the default frame context' } }) }));
              return;
            }
            if (!userEvaluation) result = { result: { value: JSON.stringify({ ready: true, uri: documentA }) } };
            else {
              const uri = scenario === 'mismatch' || scenario === 'rediscovered-mismatch' ? 'file:///B.gd' : documentA;
              try {
                const value = runInNewContext(command.params.expression!, {
                  document: { body: { dataset: { previewDocumentUri: uri } } },
                  increment: () => { evaluations++; return 42; }, Error
                });
                result = { result: { value } };
              } catch (error) {
                result = { exceptionDetails: { text: 'Uncaught', exception: { description: String(error) } } };
              }
            }
          }
          this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id: command.id, result }) }));
          if (scenario === 'world-close' && this.connection === 2 && command.method === 'Page.createIsolatedWorld') {
            // The response resolves the command, but the socket closes before its continuation.
            this.close();
          }
        });
      }
      close(): void {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.dispatchEvent(new Event('close'));
      }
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
      const result = await (scenario === 'main-world' ? evaluatePreviewMainWorldWebview : evaluatePreviewWebview)<number>('increment()', documentA);
      return { result, evaluations, submissions, connections, methods };
    } catch (error) {
      return { error: error as Error, evaluations, submissions, connections, methods };
    } finally {
      http.get = originalGet;
      globalThis.WebSocket = originalSocket;
      if (originalPort === undefined) delete process.env.GUITARDSL_E2E_CDP_PORT;
      else process.env.GUITARDSL_E2E_CDP_PORT = originalPort;
    }
  }

  it('re-discovers the same Preview after a pre-evaluation disconnect', async () => {
    const state = await simulate('before');
    assert.ifError(state.error);
    assert.strictEqual(state.result, 42);
    assert.strictEqual(state.evaluations, 1);
    assert.strictEqual(state.connections, 4);
  });

  it('never replays an evaluation after it was sent', async () => {
    const state = await simulate('after');
    assert.match(state.error?.message ?? '', /connection closed/);
    assert.strictEqual(state.submissions, 1);
    assert.strictEqual(state.connections, 2);
  });

  it('uses the default context for page-global test instrumentation', async () => {
    const state = await simulate('main-world');
    assert.ifError(state.error);
    assert.strictEqual(state.result, 42);
    assert.strictEqual(state.submissions, 1);
    assert.strictEqual(state.evaluations, 1);
    assert.ok(!state.methods.includes('Page.createIsolatedWorld') || state.methods.indexOf('Page.createIsolatedWorld') < state.methods.lastIndexOf('Runtime.enable'),
      'the operation uses the default context after discovery');
  });

  for (const scenario of ['mismatch', 'rediscovered-mismatch'] as const) {
    it('rejects a changed execution document: ' + scenario, async () => {
      const state = await simulate(scenario);
      assert.match(state.error?.message ?? '', /document identity changed/);
      assert.strictEqual(state.evaluations, 0);
      assert.strictEqual(state.submissions, 1);
      assert.strictEqual(state.connections, scenario === 'mismatch' ? 2 : 4);
    });
  }

  it('recovers a confirmed unsent evaluation after the isolated world response', async () => {
    const state = await simulate('world-close');
    assert.ifError(state.error);
    assert.strictEqual(state.result, 42);
    assert.strictEqual(state.submissions, 1);
    assert.strictEqual(state.evaluations, 1);
    assert.strictEqual(state.connections, 4);
  });

  it('never retries when WebSocket.send was invoked but threw', async () => {
    const state = await simulate('send-throws');
    assert.ok(state.error);
    assert.strictEqual(state.submissions, 1);
    assert.strictEqual(state.evaluations, 0);
    assert.strictEqual(state.connections, 2);
  });

  it('recovers a close between commands with no pending requests', async () => {
    const state = await simulate('empty-close');
    assert.ifError(state.error);
    assert.strictEqual(state.result, 42);
    assert.strictEqual(state.evaluations, 1);
    assert.strictEqual(state.connections, 4);
  }).timeout(15000);
});
