// Enforce the cap on bytes actually delivered (also for chunked or compressed
// responses). An early refusal must return the connection to the pool.
export async function readResponseBuffer(response: Response, limit: number, tooLarge: () => Error): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  let bytes = Buffer.alloc(0);
  let size = 0;
  try {
    if (Number(response.headers.get("content-length")) > limit) throw tooLarge();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, size);
      const next = size + value.byteLength;
      if (next > limit) throw tooLarge();
      if (next > bytes.length) {
        // Bound allocation count as well as total bytes for tiny chunks.
        const larger = Buffer.allocUnsafe(Math.min(limit, Math.max(next, bytes.length * 2)));
        bytes.copy(larger, 0, 0, size);
        bytes = larger;
      }
      bytes.set(value, size);
      size = next;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}
