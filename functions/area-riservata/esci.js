export const onRequestGet = () => new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": "corso=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax" } });
