import { beforeEach, describe, expect, it, vi } from "vitest";

const accountChapter = vi.fn<(accountId: string) => Promise<number | null>>();
const setAccountChapter = vi.fn();
const ensureAccountRow = vi.fn();

vi.mock("./auth", () => ({
  accountChapter: (id: string) => accountChapter(id),
  setAccountChapter: (id: string, chapter: number) =>
    setAccountChapter(id, chapter),
  ensureAccountRow: (account: unknown) => ensureAccountRow(account),
}));

const { resolveReaderChapter } = await import("./reader-progress");
const account = { id: "account-1", email: "reader@example.com" };

beforeEach(() => {
  accountChapter.mockReset();
  setAccountChapter.mockReset();
  ensureAccountRow.mockReset();
});

describe("resolveReaderChapter", () => {
  it("uses the device cookie when nobody is signed in", async () => {
    await expect(
      resolveReaderChapter({ account: null, cookieChapter: 12 }),
    ).resolves.toBe(12);
    expect(accountChapter).not.toHaveBeenCalled();
  });

  it("uses the account once it has a chapter", async () => {
    accountChapter.mockResolvedValue(50);
    await expect(
      resolveReaderChapter({ account, cookieChapter: 3 }),
    ).resolves.toBe(50);
  });

  /**
   * The rule that matters. Higher means MORE of the book revealed, so a
   * device-local cookie must not be able to advance a durable account — on a
   * shared or borrowed browser that would spoil the book on every device the
   * reader owns, all at once. The account stays authoritative even when the
   * cookie is further ahead.
   */
  it("does not let a further-ahead cookie advance the account", async () => {
    accountChapter.mockResolvedValue(3);
    await expect(
      resolveReaderChapter({ account, cookieChapter: 1200 }),
    ).resolves.toBe(3);
    expect(setAccountChapter).not.toHaveBeenCalled();
  });

  it("adopts the cookie on a first sign-in, when the account has no chapter", async () => {
    accountChapter.mockResolvedValue(null);
    await expect(
      resolveReaderChapter({ account, cookieChapter: 27 }),
    ).resolves.toBe(27);
    expect(ensureAccountRow).toHaveBeenCalledWith(account);
    expect(setAccountChapter).toHaveBeenCalledWith("account-1", 27);
  });

  it("treats chapter 1 on the account as a real answer, not a missing one", async () => {
    accountChapter.mockResolvedValue(1);
    await expect(
      resolveReaderChapter({ account, cookieChapter: 400 }),
    ).resolves.toBe(1);
    expect(setAccountChapter).not.toHaveBeenCalled();
  });
});
