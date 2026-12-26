import { setTimeout as delay } from 'node:timers/promises';
import { defaults } from 'src/dtos/config.dto.js';
import { GalleryMachineLearningRepository } from 'src/gallery/repositories/gallery-machine-learning.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { automock } from 'test/utils.js';

vi.mock('node:timers/promises', async (original) => ({
  ...(await original<typeof import('node:timers/promises')>()),
  setTimeout: vi.fn().mockResolvedValue(undefined),
}));
const readAll = vi.fn().mockResolvedValue(Buffer.from('frame'));
vi.mock('src/services/storage.service.js', () => ({ StorageService: { backendFor: () => ({ readAll }) } }));

describe('face and OCR prediction retries', () => {
  const ml = defaults.machineLearning;
  const request = vi.fn();
  const reset = new TypeError('fetch failed', {
    cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
  });
  let sut: GalleryMachineLearningRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', request.mockReset());
    sut = new GalleryMachineLearningRepository(
      // eslint-disable-next-line no-sparse-arrays
      automock(LoggingRepository, { args: [, { getEnv: () => ({}) }], strict: false }),
    );
    sut.setup({ ...ml, urls: ['http://ml:3003'], availabilityChecks: { ...ml.availabilityChecks, enabled: false } });
  });

  afterEach(() => {
    sut.teardown();
    vi.unstubAllGlobals();
  });

  it('replays a buffered frame on a socket reset without reading it again', async () => {
    request.mockRejectedValueOnce(reset).mockResolvedValueOnce(Response.json({ 'facial-recognition': [] }));
    await expect(sut.detectFaces('/frame.jpeg', ml.facialRecognition)).resolves.toMatchObject({ faces: [] });
    expect(readAll).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][1].body).toBe(request.mock.calls[0][1].body);
  });

  it('bounds OCR retries and still reports a persistent failure', async () => {
    request.mockRejectedValue(reset);
    await expect(sut.ocr('/poster.jpeg', ml.ocr)).rejects.toThrow('failed for all URLs');
    expect(request).toHaveBeenCalledTimes(3);
    expect(vi.mocked(delay).mock.calls).toEqual([[500], [2500]]);
  });

  it('does not replay a rejected request or a non-network error', async () => {
    request
      .mockResolvedValueOnce(new Response(null, { status: 422 }))
      .mockRejectedValueOnce(new Error('invalid input'));
    await expect(sut.ocr('/poster.jpeg', ml.ocr)).rejects.toThrow('failed for all URLs');
    await expect(sut.detectFaces('/frame.jpeg', ml.facialRecognition)).rejects.toThrow('failed for all URLs');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('leaves other models alone', async () => {
    request.mockRejectedValue(reset);
    await expect(sut.encodeImage('/frame.jpeg', ml.clip)).rejects.toThrow('failed for all URLs');
    expect(request).toHaveBeenCalledTimes(1);
  });
});
