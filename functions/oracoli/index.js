import { coursePage } from "../_lib/course.js";
export const onRequestGet = ({ request, env }) => coursePage("oracoli", request, env);
