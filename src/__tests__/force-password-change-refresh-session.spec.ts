import { describe, it, expect, vi } from "vitest";
import { completeForcePasswordChange } from "@/components/auth/force-password-change";

describe("GOZS-1067: ForcePasswordChange rota JWT vía refreshSession() antes de onSuccess()", () => {
  it("ejecuta updateUser → refreshSession → onSuccess en orden estricto (OPT-05: sin perfiles.update)", async () => {
    const calls: string[] = [];

    const updateUser = vi.fn(async () => {
      calls.push("updateUser");
      return { data: { user: { id: "user-1" } }, error: null };
    });
    const from = vi.fn();
    const refreshSession = vi.fn(async () => {
      calls.push("refreshSession");
      return { data: { session: {} }, error: null };
    });
    const onSuccess = vi.fn(async () => {
      calls.push("onSuccess");
    });

    const supabase = {
      auth: { updateUser, refreshSession },
      from,
    } as never;

    const result = await completeForcePasswordChange(supabase, "Definitiva-4Rt8", onSuccess);

    expect(result).toEqual({ ok: true });
    expect(updateUser).toHaveBeenCalledWith({
      password: "Definitiva-4Rt8",
      data: { must_change_password: false },
    });
    expect(from).not.toHaveBeenCalled();
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["updateUser", "refreshSession", "onSuccess"]);
  });

  it("no bloquea onSuccess() si refreshSession() falla (defensa en profundidad no fatal)", async () => {
    const updateUser = vi.fn(async () => ({ data: { user: { id: "user-2" } }, error: null }));
    const from = vi.fn(() => ({
      update: () => ({ eq: async () => ({ error: null }) }),
    }));
    const refreshSession = vi.fn(async () => {
      throw new Error("refresh unavailable");
    });
    const onSuccess = vi.fn(async () => {});

    const result = await completeForcePasswordChange(
      { auth: { updateUser, refreshSession }, from } as never,
      "Definitiva-4Rt8",
      onSuccess,
    );

    expect(result).toEqual({ ok: true });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("no invoca refreshSession() ni onSuccess() si updateUser falla", async () => {
    const refreshSession = vi.fn();
    const onSuccess = vi.fn();

    const failAuth = await completeForcePasswordChange(
      {
        auth: {
          updateUser: vi.fn(async () => ({ data: { user: null }, error: { message: "weak" } })),
          refreshSession,
        },
        from: vi.fn(),
      } as never,
      "Definitiva-4Rt8",
      onSuccess,
    );
    expect(failAuth).toEqual({ ok: false, error: "weak" });
    expect(refreshSession).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
