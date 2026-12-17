#!/usr/bin/env python3
"""ScienceFlow 科研仪器硬件网关 stdio MCP 模板（兼容 mcp 2.3.0）。

内置工具：
  - list_instruments: 只读列出已注册仪器、参数、单位与硬物理安全上下限
  - read_sensor:      只读读取传感器/仪器当前值（无副作用，免拦）
  - set_parameter:    修改仪器参数，默认 dry_run=True 预演，且强制校验物理安全上下限

默认运行在纯 Python 模拟器模式（无需物理硬件即可跑通测试）；
接入真实设备时，替换 `HardwareDriver.read` / `HardwareDriver.write` 即可对接 PyVISA / SCPI / pyserial / OPC-UA。

运行方式（stdio MCP）：
  python backend/tools/sci_templates/instrument_gateway_mcp.py
"""
from __future__ import annotations

import asyncio
import json
import math
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class ParamSpec:
    name: str
    unit: str
    min_value: float
    max_value: float
    writable: bool = True
    value: float = 0.0


class HardwareDriver:
    """硬件驱动抽象层：默认内存模拟器。

    替换真实硬件示例：
    - PyVISA / SCPI:
        import pyvisa
        rm = pyvisa.ResourceManager()
        inst = rm.open_resource("TCPIP0::192.168.1.50::inst0::INSTR")
        val = float(inst.query("MEAS:TEMP?"))
        inst.write(f"SOUR:TEMP {value}")
    - 串口 pyserial:
        import serial
        with serial.Serial("/dev/ttyUSB0", 9600, timeout=2) as ser:
            ser.write(f"SET {param} {value}\\n".encode())
    """

    def __init__(self) -> None:
        self.instruments: dict[str, dict[str, Any]] = {
            "sim-temp-01": {
                "model": "SimCryo-3000 (Simulator)",
                "protocol": "SCPI/VISA-sim",
                "params": {
                    "target_temp_k": ParamSpec("target_temp_k", "K", 4.0, 400.0, writable=True, value=300.0),
                    "sensor_temp_k": ParamSpec("sensor_temp_k", "K", 0.0, 500.0, writable=False, value=299.85),
                },
            },
            "sim-pump-01": {
                "model": "SimSyringe-Pro (Simulator)",
                "protocol": "Serial/RS232-sim",
                "params": {
                    "flow_rate_ul_min": ParamSpec("flow_rate_ul_min", "uL/min", 0.0, 500.0, writable=True, value=10.0),
                    "pressure_kpa": ParamSpec("pressure_kpa", "kPa", 0.0, 1000.0, writable=False, value=101.3),
                },
            },
            "sim-spec-01": {
                "model": "SimUVVis-800 (Simulator)",
                "protocol": "OPC-UA-sim",
                "params": {
                    "wavelength_nm": ParamSpec("wavelength_nm", "nm", 190.0, 1100.0, writable=True, value=550.0),
                    "absorbance_au": ParamSpec("absorbance_au", "AU", 0.0, 4.0, writable=False, value=0.421),
                },
            },
        }

    def read(self, instrument_id: str, parameter: str) -> tuple[float, str]:
        inst = self.instruments.get(instrument_id)
        if not inst:
            raise KeyError(f"未找到仪器：{instrument_id}")
        spec: ParamSpec | None = inst["params"].get(parameter)
        if not spec:
            raise KeyError(f"仪器 {instrument_id} 没有参数：{parameter}")
        # 模拟器：在设定值附近加极小确定性扰动模拟真实读数
        drift = 0.01 * math.sin(time.time() / 10.0) if not spec.writable else 0.0
        return round(spec.value + drift, 4), spec.unit

    def write(self, instrument_id: str, parameter: str, value: float) -> float:
        inst = self.instruments[instrument_id]
        spec: ParamSpec = inst["params"][parameter]
        spec.value = float(value)
        if instrument_id == "sim-temp-01" and parameter == "target_temp_k":
            inst["params"]["sensor_temp_k"].value = round(float(value) - 0.15, 4)
        return spec.value


class InstrumentGateway:
    """带硬物理安全限幅与默认 dry_run=True 的仪器网关。"""

    def __init__(self, driver: HardwareDriver | None = None) -> None:
        self.driver = driver or HardwareDriver()
        self.audit_log: list[dict[str, Any]] = []

    def list_instruments(self) -> list[dict[str, Any]]:
        out = []
        for iid, info in self.driver.instruments.items():
            out.append({
                "id": iid,
                "model": info["model"],
                "protocol": info["protocol"],
                "parameters": {
                    pname: {
                        "unit": p.unit,
                        "min": p.min_value,
                        "max": p.max_value,
                        "writable": p.writable,
                    }
                    for pname, p in info["params"].items()
                },
            })
        return out

    def read_sensor(self, instrument_id: str, parameter: str) -> dict[str, Any]:
        value, unit = self.driver.read(instrument_id, parameter)
        return {
            "instrument": instrument_id,
            "parameter": parameter,
            "value": value,
            "unit": unit,
            "timestamp": _now(),
        }

    def set_parameter(
        self,
        instrument_id: str,
        parameter: str,
        value: float,
        *,
        dry_run: bool = True,
        reason: str = "",
    ) -> dict[str, Any]:
        inst = self.driver.instruments.get(instrument_id)
        if not inst:
            raise KeyError(f"未找到仪器：{instrument_id}")
        spec: ParamSpec | None = inst["params"].get(parameter)
        if not spec:
            raise KeyError(f"仪器 {instrument_id} 没有参数：{parameter}")
        if not spec.writable:
            raise PermissionError(f"参数 {instrument_id}.{parameter} 为只读传感器，禁止写入")
        val = float(value)
        if not (spec.min_value <= val <= spec.max_value):
            raise ValueError(
                f"安全限幅拦截：{instrument_id}.{parameter}={val} {spec.unit} 超出允许范围 [{spec.min_value}, {spec.max_value}]"
            )
        before = spec.value
        applied = before if dry_run else self.driver.write(instrument_id, parameter, val)
        record = {
            "instrument": instrument_id,
            "parameter": parameter,
            "before": before,
            "requested": val,
            "current": applied,
            "unit": spec.unit,
            "bounds": [spec.min_value, spec.max_value],
            "dry_run": bool(dry_run),
            "applied": not dry_run,
            "reason": reason,
            "timestamp": _now(),
        }
        self.audit_log.append(record)
        return record


def create_server(gateway: InstrumentGateway | None = None):
    from mcp import types
    from mcp.server.lowlevel import Server

    gw = gateway or InstrumentGateway()
    tool_defs = [
        types.Tool(
            name="list_instruments",
            description="只读列出已挂载科研仪器、参数名、单位与硬物理安全限幅",
            input_schema={"type": "object", "properties": {}},
        ),
        types.Tool(
            name="read_sensor",
            description="只读采集指定仪器的传感器/参数当前值（无物理副作用）",
            input_schema={
                "type": "object",
                "properties": {
                    "instrument_id": {"type": "string"},
                    "parameter": {"type": "string"},
                },
                "required": ["instrument_id", "parameter"],
            },
        ),
        types.Tool(
            name="set_parameter",
            description="修改仪器参数（默认 dry_run=true 仅校验不实发；强制物理安全限幅校验）",
            input_schema={
                "type": "object",
                "properties": {
                    "instrument_id": {"type": "string"},
                    "parameter": {"type": "string"},
                    "value": {"type": "number"},
                    "dry_run": {"type": "boolean", "default": True},
                    "reason": {"type": "string", "default": ""},
                },
                "required": ["instrument_id", "parameter", "value"],
            },
        ),
    ]

    async def list_tools(_ctx, _params):
        return types.ListToolsResult(tools=tool_defs)

    async def call_tool(_ctx, params):
        name = params.name
        args = dict(params.arguments or {})
        try:
            if name == "list_instruments":
                res = gw.list_instruments()
            elif name == "read_sensor":
                res = gw.read_sensor(args["instrument_id"], args["parameter"])
            elif name == "set_parameter":
                res = gw.set_parameter(
                    args["instrument_id"],
                    args["parameter"],
                    float(args["value"]),
                    dry_run=bool(args.get("dry_run", True)),
                    reason=str(args.get("reason", "")),
                )
            else:
                raise ValueError(f"未知工具：{name}")
            return types.CallToolResult(
                content=[types.TextContent(type="text", text=json.dumps(res, ensure_ascii=False, indent=2))],
                is_error=False,
            )
        except Exception as exc:
            return types.CallToolResult(
                content=[types.TextContent(type="text", text=json.dumps({"error": str(exc)}, ensure_ascii=False))],
                is_error=True,
            )

    return Server("scienceflow-instrument-gateway", on_list_tools=list_tools, on_call_tool=call_tool)


async def _serve_stdio() -> None:
    from mcp.server.stdio import stdio_server

    server = create_server()
    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(_serve_stdio())
