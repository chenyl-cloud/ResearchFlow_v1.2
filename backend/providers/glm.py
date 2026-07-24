# -*- coding: utf-8 -*-
"""
智谱 GLM API Provider。

核验来源：https://open.bigmodel.cn/dev/api
- Base URL (OpenAI 格式): https://open.bigmodel.cn/api/paas/v4/
- 推荐模型: glm-4.7-flash（默认）、glm-4.7、glm-5.2
- JSON 输出: response_format={"type": "json_object"}（需模型支持）
- OpenAI SDK 兼容

注意：glm-4.5-flash、glm-4、glm-4-plus、glm-4-flash 已标记为过时，不再列入可用模型。

错误码映射：
- 401 → auth_failed (Key 无效)
- 402 / 403 → insufficient_balance (余额不足或权限不足)
- 429 → rate_limited (限流)
- 超时 → timeout
- 连接错误 → network_error
"""

from __future__ import annotations

from typing import Any, AsyncIterator, Dict

from backend.providers.base import BaseProvider, ProviderError


class GLMProvider(BaseProvider):
    """智谱 GLM API Provider。"""

    DISPLAY_NAME = "智谱 GLM"
    DEFAULT_BASE_URL = "https://open.bigmodel.cn/api/paas/v4/"
    DEFAULT_MODEL = "glm-4.7-flash"
    AVAILABLE_MODELS = ("glm-4.7-flash", "glm-4.7", "glm-5.2")

    # v1.2 输出 13 模块完整 JSON 需要更大输出窗口
    V12_MAX_OUTPUT_TOKENS = 8000   # brief 模式
    V12_DETAILED_MAX_OUTPUT_TOKENS = 16000  # detailed 模式

    @property
    def provider_id(self) -> str:
        return "glm"

    def _build_async_client(self):
        """构造 OpenAI SDK 异步客户端，base_url 指向智谱。"""
        from openai import AsyncOpenAI
        return AsyncOpenAI(
            api_key=self._api_key or "missing",
            base_url=self._base_url,
            timeout=self._timeout,
        )

    def set_max_output_tokens(self, tokens: int) -> None:
        """动态设置最大输出 tokens（v1.2 detailed 模式需要更大窗口）。"""
        if isinstance(tokens, int) and tokens > 0:
            self._max_output_tokens = tokens

    async def test_connection(self) -> Dict[str, Any]:
        """测试 Key 是否有效（发送最简 chat 请求）。

        连接测试固定使用最小参数，不发送任何扩展字段：
        - model: glm-4.7-flash（固定，不依赖前端传入的 model）
        - messages: 极简测试消息
        - max_tokens: 16
        - temperature: 0.1
        - stream: False

        禁止发送：response_format、thinking、reasoning_effort、tools、
        tool_choice、max_output_tokens、JSON Schema、完整论文 Prompt。
        """
        try:
            client = self._build_async_client()
            response = await self._run_with_timeout(
                client.chat.completions.create(
                    model="glm-4.7-flash",
                    messages=[{"role": "user", "content": "Reply with OK only."}],
                    max_tokens=16,
                    temperature=0.1,
                    stream=False,
                ),
                timeout=min(self._timeout, 30.0),
                on_timeout_msg="GLM 连接测试超时，请检查网络或稍后重试。",
            )
            return {
                "success": True,
                "message": "GLM 连接成功。",
                "model": "glm-4.7-flash",
                "provider": self.provider_id,
            }
        except ProviderError:
            raise
        except Exception as exc:
            raise self.normalize_error(exc) from exc

    async def analyze(self, system_prompt: str, user_prompt: str) -> Dict[str, Any]:
        """非流式分析，要求 JSON 输出。"""
        try:
            client = self._build_async_client()
            kwargs: Dict[str, Any] = {
                "model": self._model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "max_tokens": self._max_output_tokens,
                "temperature": self._temperature,
            }
            # GLM 部分模型支持 response_format JSON 模式
            try:
                response = await self._run_with_timeout(
                    client.chat.completions.create(
                        response_format={"type": "json_object"},
                        **kwargs,
                    ),
                    timeout=self._timeout,
                    on_timeout_msg="GLM 请求超时，请稍后重试或缩短输入内容。",
                )
            except Exception as fmt_exc:
                # 若 response_format 不被支持，则降级为普通模式
                err = self.normalize_error(fmt_exc)
                if err.error_type in ("invalid_response", "unknown"):
                    response = await self._run_with_timeout(
                        client.chat.completions.create(**kwargs),
                        timeout=self._timeout,
                        on_timeout_msg="GLM 请求超时，请稍后重试或缩短输入内容。",
                    )
                else:
                    raise
            content = ""
            if response and response.choices:
                content = response.choices[0].message.content or ""
            usage: Dict[str, Any] = {}
            if response and getattr(response, "usage", None):
                usage = {
                    "prompt_tokens": getattr(response.usage, "prompt_tokens", 0),
                    "completion_tokens": getattr(response.usage, "completion_tokens", 0),
                    "total_tokens": getattr(response.usage, "total_tokens", 0),
                }
            self._last_usage = usage
            return {
                "content": content,
                "usage": usage,
                "model": self._model,
                "provider": self.provider_id,
            }
        except ProviderError:
            raise
        except Exception as exc:
            raise self.normalize_error(exc) from exc

    async def stream_analyze(
        self, system_prompt: str, user_prompt: str
    ) -> AsyncIterator[str]:
        """v1.1 流式降级为非流式单次返回。"""
        result = await self.analyze(system_prompt, user_prompt)
        yield result.get("content", "")

    @staticmethod
    def _extract_glm_upstream_error(error: Exception) -> Dict[str, Any]:
        """安全提取智谱上游响应中的错误信息。

        返回字典包含：status_code, code, message, request_id。
        不会提取到 API Key、Authorization Header、论文正文或系统 Prompt。
        """
        result: Dict[str, Any] = {
            "status_code": 0,
            "code": "",
            "message": "",
            "request_id": "",
        }
        if not error:
            return result

        # 提取 HTTP status_code
        for attr in ("status_code", "code", "http_status"):
            v = getattr(error, attr, None)
            if isinstance(v, int):
                result["status_code"] = v
                break

        # 尝试从 error.response 提取结构化错误体（OpenAI SDK 格式）
        resp = getattr(error, "response", None)
        if resp is not None:
            try:
                body = getattr(resp, "json", None)
                if callable(body):
                    data = body()
                else:
                    data = resp if isinstance(resp, dict) else {}
                if isinstance(data, dict):
                    err_obj = data.get("error") if isinstance(data.get("error"), dict) else {}
                    if err_obj:
                        result["code"] = str(err_obj.get("code", "") or "")
                        result["message"] = str(err_obj.get("message", "") or "")
                        result["request_id"] = str(err_obj.get("request_id", "") or "")
                    if not result["request_id"] and data.get("request_id"):
                        result["request_id"] = str(data.get("request_id"))
            except Exception:
                pass

        # 备选：从错误消息字符串提取关键信息
        if not result["message"]:
            msg = str(error)
            # 简单解析 "Error code: 400 - {'error': {'code': '...', 'message': '...'}}"
            import re
            m = re.search(r"['\"]message['\"]\s*:\s*['\"]([^'\"]+)['\"]", msg)
            if m:
                result["message"] = m.group(1)
            m = re.search(r"['\"]code['\"]\s*:\s*['\"]([^'\"]+)['\"]", msg)
            if m:
                result["code"] = m.group(1)
            m = re.search(r"['\"]request_id['\"]\s*:\s*['\"]([^'\"]+)['\"]", msg)
            if m:
                result["request_id"] = m.group(1)

        return result

    @staticmethod
    def _is_coding_plan_error(upstream: Dict[str, Any], msg_lower: str) -> bool:
        """判断是否可能是 Coding Plan Key 误用在普通开放平台端点。"""
        if "coding" in msg_lower or "plan" in msg_lower:
            return True
        if "interface mismatch" in msg_lower:
            return True
        code = (upstream.get("code") or "").lower()
        if "coding" in code or "plan" in code:
            return True
        return False

    def normalize_error(self, error: Exception) -> ProviderError:
        """将 GLM/OpenAI SDK 异常映射为 ProviderError。"""
        msg = str(error) if error else ""
        msg = self._redact_key(msg)
        msg_lower = msg.lower()

        upstream = self._extract_glm_upstream_error(error)
        status_code = upstream["status_code"]
        upstream_code = upstream["code"]
        upstream_msg = self._redact_key(upstream["message"])
        request_id = upstream["request_id"]

        # 从字符串回退提取 status_code
        if status_code == 0:
            if "401" in msg or "authentication" in msg_lower or "unauthorized" in msg_lower or "invalid api key" in msg_lower:
                status_code = 401
            elif "402" in msg or "balance" in msg_lower or "insufficient" in msg_lower:
                status_code = 402
            elif "403" in msg or "forbidden" in msg_lower or "permission" in msg_lower:
                status_code = 403
            elif "429" in msg or "rate" in msg_lower:
                status_code = 429
            elif "413" in msg or "too long" in msg_lower or "context length" in msg_lower:
                status_code = 413
            elif "400" in msg:
                status_code = 400
            elif "timeout" in msg_lower or "timed out" in msg_lower:
                return ProviderError("timeout", "请求超时，请稍后重试。", retryable=True)
            elif "connection" in msg_lower or "network" in msg_lower:
                return ProviderError("network_error", "网络连接错误，请检查网络后重试。", retryable=True)

        # 构建用户可见的详细消息（安全，不含 Key 或正文）
        detail_parts: List[str] = []
        if upstream_msg and upstream_msg != msg:
            detail_parts.append(upstream_msg)
        elif upstream_code and upstream_code != str(status_code):
            detail_parts.append(f"错误码: {upstream_code}")
        if request_id:
            detail_parts.append(f"请求 ID: {request_id}")
        detail = " ".join(detail_parts)

        # 区分 Coding Plan Key
        is_coding_plan = self._is_coding_plan_error(upstream, msg_lower)

        if status_code == 401:
            return ProviderError(
                "auth_failed",
                "GLM API Key 无效或已过期，请检查后重新输入。",
                retryable=False,
                status_code=401,
            )
        if status_code in (402, 403):
            if is_coding_plan:
                return ProviderError(
                    "insufficient_balance",
                    "当前 Key 可能属于 Coding Plan，请使用普通开放平台 API Key，或切换到 Coding Plan 专用端点。",
                    retryable=False,
                    status_code=status_code,
                )
            return ProviderError(
                "insufficient_balance",
                "GLM 账户余额不足或权限不足，请检查后使用。",
                retryable=False,
                status_code=status_code,
            )
        if status_code == 429:
            return ProviderError(
                "rate_limited",
                "GLM 请求过于频繁，请稍后再试。" + (f" {detail}" if detail else ""),
                retryable=True,
                status_code=429,
            )
        if status_code == 413:
            return ProviderError(
                "context_length_exceeded",
                "输入过长，请缩短发送范围。",
                retryable=False,
                status_code=413,
            )
        if 400 <= status_code < 500:
            # 400 参数错误：显示上游具体业务错误，帮助用户定位
            base = "GLM 请求参数错误"
            if detail:
                user_msg = f"{base}：{detail}"
            else:
                user_msg = f"{base}（HTTP {status_code}）。"
            return ProviderError(
                "invalid_response",
                user_msg,
                retryable=False,
                status_code=status_code,
            )
        if status_code >= 500:
            return ProviderError(
                "network_error",
                f"GLM 服务端错误（HTTP {status_code}），请稍后重试。",
                retryable=True,
                status_code=status_code,
            )

        if "json" in msg_lower or "parse" in msg_lower:
            return ProviderError("schema_validation_failed", "GLM 响应格式错误，无法解析为 JSON。", retryable=False)

        return ProviderError("unknown", msg or "未知错误。", retryable=False)
