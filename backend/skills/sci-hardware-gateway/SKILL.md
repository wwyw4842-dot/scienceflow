---
name: "sci-hardware-gateway"
description: "科研仪器硬件接入规范：PyVISA/SCPI/串口/OPC-UA/ELN-LIMS 独立网关 MCP、只读查询免拦、写/触发强制 dry-run 与物理安全限幅"
metadata: {"by": "pi", "bot": "stat", "at": "2026-12-17T00:00:00+00:00", "run": "builtin", "version": "1"}
---

# 科研仪器与硬件网关接入（Instrument Hardware Gateway）

当需要读取实验室传感器/仪器数据、对接 ELN/LIMS 系统，或通过 PyVISA/SCPI/串口/OPC-UA 控制实验设备时使用本技能。

## 1. 架构隔离原则
- **严禁在 `run_code` 中直接操作物理总线**（如 `/dev/ttyUSB*`、GPIB/VISA 写入或未限幅 PLC 寄存器）。
- 所有仪器通信必须封装在独立的 **Instrument Gateway MCP** 进程中（参考模板：`backend/tools/sci_templates/instrument_gateway_mcp.py`），通过 `add_mcp` 或前端「添加外部 MCP」挂载。

## 2. 读写分离与双重安全闸门
- **只读查询（`list_instruments`、`read_sensor`）**：无物理副作用，可直接调用并把采集数据保存为 CSV/JSON 供后续分析。
- **写参数 / 触发执行（`set_parameter`）**：
  1. **硬物理限幅（Hardware Safety Bounds）**：网关服务端强制校验 `min_value <= value <= max_value`（如最高温度、最大电压/电流、最大流速），越界直接拒绝，绝不透传给设备。
  2. **默认 `dry_run=True` 预演**：首次下发参数必须先以 `dry_run=True` 校验目标值、当前值与预计影响。
  3. **人工确认再实发**：真正修改物理设备参数（`dry_run=False`）前，必须向实验负责人清晰说明仪器名、参数、目标值与撤回方式，获得明确确认后再执行。

## 3. 常见协议替换指引
- **PyVISA / SCPI（示波器、源表、光谱仪）**：在网关驱动层用 `pyvisa.ResourceManager().open_resource(addr)` 替换模拟器读/写，先发 `*IDN?` 校验设备身份。
- **串口 / Modbus（温控仪、注射泵、天平）**：使用 `pyserial` / `pymodbus` 设置超时与校验和，单设备加进程互斥锁防指令交错。
- **OPC-UA / ELN-LIMS**：使用独立只读/受限 Token（通过环境变量名注入），所有采集数据附带时间戳、设备序列号与校准状态。

## 4. 数据留痕
- 采集到的原始实验数据存为只读文件，并在实验日志中记录仪器型号、序列号、参数设定与 `manifest.json` 哈希，确保数据可追溯。
