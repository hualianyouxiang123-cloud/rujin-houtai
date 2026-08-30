import * as OTPAuth from "otpauth";
import QRCode from "qrcode";
import type { NextRequest } from "next/server";
import { withAuth, fail, ok } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export async function POST(request: NextRequest) {
  return withAuth(request, async (user) => {
    if (user.role !== "SUPER_ADMIN") return fail("只有总管理员需要绑定动态验证码", 403);
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    const totp = new OTPAuth.TOTP({
      issuer: "Deposit Console",
      label: user.username,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    });
    const uri = totp.toString();
    const qrDataUrl = await QRCode.toDataURL(uri, { margin: 1, width: 240 });
    await prisma.user.update({ where: { id: user.id }, data: { totpSecret: secret } });
    return ok({ secret, uri, qrDataUrl });
  });
}
