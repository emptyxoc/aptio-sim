import type { BindingRule } from '@aptio/contracts';

/**
 * Additions to the contract's match, all optional and all case-insensitive expressions:
 * `section` is the nearest subtitle above the row, `above` the nearest text row above that fits, `below`
 * the next prompt. Groups are numbered prompt first, then above, section, formTitle, below; use them as $1..$9 in
 * `path` and `computed`.
 */
export interface RowRule extends BindingRule {
  match: BindingRule['match'] & { section?: string; above?: string; below?: string };
  /** Expression for the interface family, such as '^gigabyte'. */
  family?: string;
  /** Where the format was seen: a printf string of the module, or a picture. Left out: not proven. */
  formatFrom?: 'firmware' | 'measured';
}

type Match = RowRule['match'];
type Scope = Pick<RowRule, 'vendor' | 'board' | 'family' | 'formatFrom'>;

const rule = (id: string, match: Match | string, value: RowRule['value'], scope: Scope = {}): RowRule => ({
  id, scope: scope.board ? 'board' : scope.vendor ? 'vendor' : 'generic', ...scope,
  match: typeof match === 'string' ? { prompt: match } : match, value,
});
const path = (p: string, format = '{v}'): RowRule['value'] => ({ path: p, format });
const computed = (name: string, format?: string): RowRule['value'] => (format ? { computed: name, format } : { computed: name });

/** Sensor names -> temperature id. */
const TEMPERATURES: [string, string, string][] = [
  ['cpu', '^(?:CPU(?: Package| Core| Socket)?(?: Temperature| Temp\\.?)?|CPUTIN temperature)$', 'cpu'],
  ['board', '^(?:(?:MB|M\\/B|Mother ?Board|System(?: 1)?)(?: Temperature| Temp\\.?)?|SYSTIN temperature|System temperature ?1)$', 'board'],
  ['chipset', '^(?:(?:PCH(?: CORE)?|Chipset)(?: [12])?(?: Temperature| Temp\\.?)?|PCH DTS Temp from PCH)$', 'chipset'],
  ['vrm', '^(?:VRM(?: MOS)?|MOS)(?: Temperature| Temp\\.?)?$', 'vrm'],
];
/** Connectors for external sensors, and sensors that the virtual hardware does not have. */
const NO_SENSOR = '^(?:T[_ ]?Sensor ?\\d?(?: Temperature)?|EC_TEMP ?\\d|System 2|PCIE ?x\\d+|(?:DIMM\\.2|DIMM|M\\.2) (?:T_?)?(?:Sensor|Thermistor).*|(?:Thermal Sensor|AUXTIN) ?\\d.*|System temperature ?[2-9]|Water (?:In|Out)(?: T_Sensor)?.*|Water Block.*|Flow Rate.*)$';

/** Voltage names -> rail id. A rail that the preset does not have leaves the row unbound. */
const VOLTAGES: [string, string, string][] = [
  ['12v', '^\\+? ?12(?:\\.0+)?V(?: Voltage)?$', '12v'],
  ['5v', '^\\+? ?5(?:\\.0+)?V(?: Voltage)?$', '5v'],
  ['3v3', '^(?:\\+? ?3\\.30?V(?: Voltage)?|VCC3V?|AVCC)$', '3v3'],
  ['vbat', '^VBAT$', 'vbat'],
  ['vcore', '^(?:CPU ?V(?:CORE|core)(?: Voltage)?|(?:VRM )?CPU (?:P-)?Core(?: [0-3])? Voltage(?: \\(.*\\))?|CPU VCORE(?: Voltage)?|CPU Voltage|Vcore(?: Voltage)?|CPU HWM Voltage|VDDCR CPU Voltage|P-core(?: Voltage)?|P\\/E Core Volt\\.)$', 'vcore'],
  ['vccsa', '^(?:CPU )?(?:VCC ?SA|System Agent)(?: Voltage)?$', 'vccsa'],
  ['vccio', '^(?:CPU )?VCC ?IO(?: Voltage)?$', 'vccio'],
  ['vccin', '^(?:CPU (?:Input|VCCIN)|VCCIN|CPU VRIN(?: External)?|VRM Core Input)(?: Voltage)?(?:\\(VCCIN\\))?$', 'vccin'],
  ['cache', '^(?:CPU )?(?:Cache|Ring|Uncore)(?: Voltage)?$', 'cache'],
  ['dram', '^(?:DRAM|DIMM|Memory|DRAM VDD|Current DIMM VDD|DRAM Channel A\\/B|DRAM (?:AB|CH\\.?A)|DDR VDD)(?: Voltage)?$', 'dram'],
  ['dramvddq', '^(?:Current DIMM VDDQ|DRAM VDDQ|DDR VDDQ)(?: Voltage)?$', 'dramvddq'],
  ['dramvpp', '^(?:Current VPP|DRAM VPP|DDR VPP)(?: Voltage)?$', 'dramvpp'],
  ['vdd2', '^(?:(?:CPU )?VDD2|Memory Controller|IMC VDD|CPU VDD2)(?: Voltage)?$', 'vdd2'],
  ['pch082', '^PCH 0\\.82V$', 'pch'],
  ['pch', '^(?:PCH Core|PCH|Chipset Core|PCH 1\\.05V?|PCH 0\\.82V)(?: Voltage)$', 'pch'],
  ['soc', '^(?:CPU (?:NB\\/SOC|SOC|VCORE SOC|VDDSOC)|VDDCR[_ ]SOC|SOC)(?: Voltage)?$', 'soc'],
  ['vddio', '^(?:CPU VDDIO(?: MEM)?|CPU VDDIO ?\\/ ?MC|(?:Current )?APU VDDIO|Current VDD_MEM)(?: Voltage)?$', 'vddio'],
  ['vddmisc', '^(?:VDD_?MISC|CPU VCORE MISC|MISC)(?: Voltage)?$', 'vddmisc'],
  ['vdd18', '^(?:CPU VDD18|CPU 1\\.8V|\\+1\\.8V)(?: Voltage)?$', 'vdd18'],
  ['pm1v0', '^PM VDD1V$', 'pm1v0'],
  ['pm1v8', '^PM VCC18$', 'pm1v8'],
];

const FAN = '^((?:CPU|SYS|CHA|CHASSIS|SYSTEM|CASE|AIO|W|WATER|H)[ _]?(?:FAN|OPT(?:IONAL)?|PUMP)?(?: FAN)?[ _]?\\d?(?:[ _]?(?:PUMP|OPT))?\\+?)(?: Fan)?(?: Speed)?$';

/** The pictures of the MB10-DS1 manual show these formats, and its modules hold the same printf strings. */
const SEEN: Scope = { formatFrom: 'measured' };
const GIGABYTE_UI: Scope = { vendor: 'gigabyte', family: '^gigabyte' };

interface Units { mhz: string; mts: string; volt: string; rpm: string; celsius: string; dramVolt?: string }

/** Sensors and clocks, in one format per vendor. */
function measured(prefix: string, u: Units, scope: Scope): RowRule[] {
  return [
    // Nothing proves how a vendor prints degrees, so these rules carry no source.
    ...TEMPERATURES.map(([id, prompt, sensor]) => rule(`${prefix}.temp.${id}`, prompt, u.celsius ? path(`temperatures.${sensor}`, u.celsius) : computed(`tempCF:${sensor}`), { ...scope, formatFrom: undefined })),
    ...VOLTAGES.map(([id, prompt, rail]) => rule(`${prefix}.volt.${id}`, prompt, path(`voltages.${rail}`, /^dram|^vddio/.test(id) && u.dramVolt ? u.dramVolt : u.volt), scope)),
    // Before the fan names, because "Fan Speed" alone takes its header from the page.
    rule(`${prefix}.fan.page`, { prompt: '^Fan Speed$', formTitle: '^(\\w+(?:FAN|OPT|PUMP)\\w*)$' }, computed('fan:$1', u.rpm), scope),
    rule(`${prefix}.fan`, { prompt: FAN, formTitle: 'fan|monitor|health|status' }, computed('fan:$1', u.rpm), scope),
    rule(`${prefix}.cpu.frequency`, '^(?:CPU (?:Speed|Frequency)|Adjusted CPU Frequency|Processor Speed)$', computed('cpuMHz', u.mhz), scope),
    rule(`${prefix}.cpu.frequency.section`, { prompt: '^(?:Speed|Frequency)$', section: '^(?:CPU|Processor)' }, computed('cpuMHz', u.mhz), scope),
    rule(`${prefix}.cpu.bclk`, '^(?:BCLK|BCLK Frequency(?: \\(pcode\\))?|CPU BCLK|Host Clock)$', path('cpu.bclkMHz', u.mhz.replace(/\{v.*?\}/, '{v:0.00}')), scope),
    rule(`${prefix}.memory.speed`, '^(?:Memory (?:Frequency|Speed)|DRAM Frequency|Adjusted DRAM (?:Speed|Frequency))$', path('memory.speedMTs', u.mts), scope),
    rule(`${prefix}.memory.speed.section`, { prompt: '^(?:Speed|Frequency)$', section: '^Memory' }, path('memory.speedMTs', u.mts), scope),
  ];
}

/** What several vendors and AMI's own pages share. */
const GENERIC: RowRule[] = [
  rule('generic.bios.version', '^BIOS Version$', path('board.biosVersion')),
  rule('generic.bios.date', '^(?:BIOS (?:Build )?Date|Build Date|BIOS Release Date)$', computed('biosDate'), { formatFrom: 'firmware' }),
  rule('generic.bios.core', '^Core Version$', computed('identity:coreVersion')),
  // Both stand in the same file. Without the word "Recovery", because that part can be older.
  rule('generic.me.version', '^ME (?:FW |Firmware )?Version$', computed('identity:meVersion')),
  rule('generic.agesa', '^AGESA Version$', computed('identity:agesaVersion')),
  // Gigabyte keeps its own version here ("F06" on the MB10-DS1). Not proven for other vendors.
  rule('gigabyte.bios.project', '^Project Version$', path('board.biosVersion'), { vendor: 'gigabyte', formatFrom: 'measured' }),
  rule('generic.bios.buildtime', '^Build Date and Time$', computed('biosDateTime'), SEEN),
  rule('generic.board.model', '^(?:Model Name|Board Name|Product Name ?:?|Project Name)$', path('board.model')),
  rule('generic.board.lan', '^(?:(?:Intel|Realtek)(?: \\d\\.?\\d?G)?(?: PCIe)? )?LAN MAC Address$', computed('mac')),
  rule('generic.board.lan.n', '^LAN(\\d) MAC Address$', computed('macDash:$1'), SEEN),

  // Server boards.
  rule('server.bmc', '^BMC Firmware Version$', path('board.bmc.firmware'), SEEN),
  rule('server.sdr', '^SDR Version$', path('board.bmc.sdr'), SEEN),
  rule('server.fru', '^FRU Version$', path('board.bmc.fru'), SEEN),
  rule('server.fru.fields', { prompt: '^((?:System|Board|Chassis) (?:Manufacturer|Product Name|Version|Serial Number))$', formTitle: '^FRU Information$' }, path('board.fru.$1'), SEEN),
  rule('server.bmc.ip', { prompt: '^Station IP address$', formTitle: 'BMC' }, path('board.bmc.ip'), SEEN),
  rule('server.bmc.mask', { prompt: '^Subnet mask$', formTitle: 'BMC' }, path('board.bmc.mask'), SEEN),
  rule('server.bmc.router', { prompt: '^Router IP address$', formTitle: 'BMC' }, path('board.bmc.router'), SEEN),
  rule('server.bmc.mac', { prompt: '^Station MAC address$', formTitle: 'BMC' }, path('board.bmc.mac'), SEEN),
  rule('server.bmc.ipv6', '^IPv6 BMC Lan IP Address\\/Prefix Length$', path('board.bmc.ipv6'), SEEN),
  rule('server.me', { prompt: '^(Operational Firmware Version|ME Firmware Type|Recovery Firmware Version|ME Firmware Features|ME Firmware Status #\\d|Current State|Error Code)$', formTitle: 'ME Configuration' }, path('board.me.$1'), SEEN),
  rule('generic.csm', '^CSM16 Module Version$', path('board.csm'), SEEN),
  rule('generic.usb', { prompt: '^N\\/A$', above: '^USB (Controllers|Devices):$', formTitle: '^USB Configuration$' }, computed('usb:$1', '      {v}'), SEEN),
  rule('generic.pch', '^(?:Intel PCH SKU Name|PCH SKU)$', path('board.chipset')),
  rule('generic.pch.name', { prompt: '^Name$', section: '^PCH' }, path('board.chipset')),

  rule('generic.cpu.brand', '^(?:Brand String|Processor Type|CPU Type|CPU Brand(?: Name| String)?)$', path('cpu.model')),
  // The CPU page of ASUS setups starts with the processor name, without a prompt.
  rule('generic.cpu.brand.line', { prompt: '^N\\/A$', below: '^(?:Brand String|CPU Signature)$' }, path('cpu.model')),
  rule('generic.cpu.signature', '^(?:CPU Signature|CPUID|Processor (?:CPU)?ID)$', path('cpu.cpuid')),
  rule('generic.cpu.microcode8', '^Micro ?code (?:Patch|Revision)$', computed('cpuMicrocode', '{v:X8}'), SEEN),
  rule('generic.cpu.microcode', '^(?:Micro ?code(?: Version)?|Processor Patch|Update Revision)$', path('cpu.microcode')),
  // Intel's reference setup for servers: "%08x%c", "%1d.%03dGHz", "%02xH", "  %4dKB", " %5dKB". The star marks the boot processor.
  ...([
    ['id', '^Processor ID$', computed('cpuidNumber', '{v:x8}*')], ['frequency', '^Processor Frequency$', computed('cpuMHz', '{v/1000:0.000}GHz')],
    ['max', '^Processor Max Ratio$', path('cpu.baseRatio', '{v:x2}H')], ['min', '^Processor Min Ratio$', computed('cpuMinRatio', '{v:x2}H')],
    ['l1', '^L1 Cache RAM$', computed('l1TotalKB', '  {v:4d}KB')], ['l2', '^L2 Cache RAM$', path('cpu.cacheL2KB', '  {v:4d}KB')],
    ['l3', '^L3 Cache RAM$', path('cpu.cacheL3KB', ' {v:5d}KB')], ['version', '^Processor 0 Version$', path('cpu.model')],
  ] as const).map(([id, prompt, value]) => rule(`intel.server.cpu.${id}`, { prompt, formTitle: '^Processor Configuration$' }, value, SEEN)),
  rule('generic.cpu.max', '^Max CPU Speed$', computed('cpuBaseMHz', '{v:0} MHz')),
  rule('generic.cpu.min', '^Min CPU Speed$', computed('cpuMinMHz', '{v:0} MHz')),
  rule('generic.cpu.cores.threads', '^(?:Number of (?:Processors|(?:Performance|Efficient)-?cores)|Processor [PE]-Cores)$', computed('cpuCoresThreads')),
  rule('generic.cpu.cores', '^(?:Processor Cores?|Core Number|Active Processor Cores)$', path('cpu.cores')),
  rule('generic.cpu.stepping', { prompt: '^Stepping$', section: '^(?:CPU|Processor)' }, computed('cpuStepping')),
  rule('generic.cpu.vtx', '^Intel VT-x T(?:ech|hch)nology$', computed('vtx')),
  rule('generic.cpu.vtd', '^VT-d(?: Capability)?$', computed('vtd')),
  rule('generic.cpu.ht', '^(?:Intel )?(?:Hyper[- ]?Threading|HT) Technology$', computed('hyperThreading')),
  rule('generic.cpu.eist', '^EIST Technology$', computed('eist')),
  // No processor in the list has one.
  rule('generic.cpu.l4', '^L4 Cache$', computed('keep')),
  rule('generic.cpu.l1d', '^L1 Data Cache$', computed('l1Data')),
  rule('generic.cpu.l1i', '^L1 (?:Instruction|Code) Cache$', computed('l1Code')),
  rule('generic.cpu.l2', '^L2 Cache$', computed('l2')),
  rule('generic.cpu.l3', '^L3 Cache(?: RAM| Size)?$', path('cpu.cacheL3KB', '{v/1024} MB')),

  rule('generic.memory.total', '^(?:Total Memory|Physical Memory|Memory Size)$', computed('totalMemoryMB', '{v:4d} MB'), SEEN),
  rule('generic.memory.size.section', { prompt: '^Size$', section: '^Memory$' }, computed('totalMemoryMB', '{v}MB')),
  rule('generic.memory.timings', '^(?:Memory Timings \\()?tCL-tRCD-tRP-tRAS\\)?$', computed('timings')),
  rule('generic.memory.cl', '^CAS Latency \\(tCL\\)$', path('memory.timings.cl')),
  rule('generic.memory.rcd', '^(?:CAS to RAS|RAS to CAS) \\(tRCD(?:min)?\\)$', path('memory.timings.rcd')),
  rule('generic.memory.rp', '^Row Precharge \\(tRP(?:min)?\\)$', path('memory.timings.rp')),
  rule('generic.memory.ras', '^Active to Precharge \\(tRAS(?:min)?\\)$', path('memory.timings.ras')),
  // Intel reference setup: rows below "Channel 0 Slot 1" or "MC 0 Ch 0 DIMM 1" describe that slot.
  rule('generic.slot.status', '^Channel (\\d) Slot (\\d)$', computed('slot:status:$1,$2')),
  rule('generic.slot.status.mc', '^MC (\\d) Ch 0 DIMM (\\d)$', computed('slot:status:$1,$2')),
  ...(['Size:sizeType', 'Number of Ranks:ranks', 'Manufacturer:manufacturer'].flatMap((x) => {
    const [prompt, field] = x.split(':') as [string, string];
    return [
      rule(`generic.slot.${field}`, { prompt: `^${prompt}$`, above: '^Channel (\\d) Slot (\\d)$' }, computed(`slot:${field}:$1,$2`)),
      rule(`generic.slot.${field}.mc`, { prompt: `^${prompt}$`, above: '^MC (\\d) Ch 0 DIMM (\\d)$' }, computed(`slot:${field}:$1,$2`)),
    ];
  })),

  rule('generic.sata', '^(SATA6G_\\d+(?:_E\\d)?|Serial ATA Port \\d+|SATA3? Port ?\\d+|SATA3_\\d+)(?: ?\\(.*\\))?$', computed('sata:$1')),
  rule('generic.nvme', { prompt: '^Controller (\\d+)$', formTitle: 'NVMe' }, computed('nvme:$1')),
  rule('generic.nvme.size', { prompt: '^Nvme Size$', above: '^Controller (\\d+)$' }, computed('nvmeSize:$1')),

  rule('generic.nosensor', NO_SENSOR, computed('keep')),
  // Nothing sets a password or saves an overclocking profile outside the setup itself.
  rule('generic.password.state', '^(?:Administrator|Supervisor|User) Password$', computed('keep')),
  rule('generic.hdd.password', '^HDD (?:User|Master) Pwd Status ?:?$', computed('keep')),
  rule('generic.password.min', '^Minimum length$', computed('password:min')),
  rule('generic.password.max', '^Maximum length$', computed('password:max')),
];

/** Only for text rows: questions of the kinds date and time belong to the setup session. */
const CLOCK: RowRule[] = [
  rule('generic.clock.date', { prompt: '^(?:System )?Date$' }, computed('dateUS')),
  rule('generic.clock.time', { prompt: '^(?:System )?Time$' }, computed('time')),
];

/**
 * Formats come from the printf strings of the setup modules (tools/format-strings.ts), for example
 * "%d.%03d V" and "%d RPM" (ASUS, MSI), "%d.%sMHz", "%2d.%s V", "%8d RPM" (Gigabyte).
 */
const ASUS: RowRule[] = [
  rule('asus.bios.version', '^BIOS Version$', path('board.biosVersion', '{v} x64'), { vendor: 'asus' }),
  ...measured('asus', { mhz: '{v:0} MHz', mts: '{v:0} MHz', volt: '{v:0.000} V', rpm: '{v} RPM', celsius: '' }, { vendor: 'asus', formatFrom: 'firmware' }),
  rule('asus.target.cpu', '^(?:Target|Current) (?:CPU|Turbo Core\\d?)(?: (?:Turbo-Mode|Performance Core|@ AVX[-\\d]*))? (?:Frequency|Speed) ?:', computed('cpuMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.target.dram', '^(?:Target DRAM|Current Memory) (?:Frequency|Speed) ?:', path('memory.speedMTs', '{v:0}MHz'), { vendor: 'asus' }),
  // Speeds that follow from the CPU or are the usual ones of the platform. The images have only "N/A" in their place.
  rule('asus.target.cache', '^Target (?:CPU )?Cache (?:Frequency|Speed) ?:', computed('cacheMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.target.ecore', '^Target CPU Efficient Core Speed ?:', computed('cacheMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.target.dmi', '^Target DMI/PCIE (?:Frequency|Speed) ?:', path('cpu.bclkMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.target.igpu', '^Target (?:iGPU|GPU|CPU Graphics) (?:Frequency|Speed) ?:', computed('igpuMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.target.fclk', '^Target FCLK (?:Frequency|Speed) ?:', computed('fclkMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.current.nb', '^Current NB Frequency ?:', computed('northbridgeMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.current.ht', '^Current HT Link Speed ?:', computed('htLinkMHz', '{v:0}MHz'), { vendor: 'asus' }),
  rule('asus.profile', '^Profile \\d status:$', computed('keep'), { vendor: 'asus' }),
  rule('asus.temp.dimm', '^DIMM ([A-D]\\d?) Temperature$', computed('dimmTempCF:$1'), { vendor: 'asus' }),
  // Headers and cables for which the virtual board has nothing plugged in. The setup writes "N/A" there.
  rule('asus.sensor.absent', { prompt: '^(?:(?:Extension|OPT|High Amp|HAMP|Extra Flow|M\\.2|Power|PWR_FAN|W_FLOW|WATER_FLOW)(?: ?Fan)?(?: \\d)?(?: Fan)? Speed|Chassis Fan \\dP\\d Speed|(?:EXT_Sensor|OPT|SENSOR|Subzero Sense )\\d +Temperature|W(?:ATER)?_(?:IN|OUT) Temperature|DIMM\\.2 Ambient Temperature \\d|VGA\\d (?:Core|MEM|PLL) Voltage)$', formTitle: 'monitor' }, computed('text:N/A'), { vendor: 'asus' }),
  rule('asus.fan.pch', { prompt: '^PCH Fan Speed$', formTitle: 'monitor' }, computed('text:2500 RPM'), { vendor: 'asus' }),
  // Supplies without a value of their own in the virtual hardware: the usual one of the platform.
  ...([
    ['haswell.io', 'CPU (?:Analog|Digital) I\\/O', '1.008'], ['vdda25', 'VDDA2\\.5V', '2.504'], ['vttcpu', '(?:2nd )?VTT ?CPU', '1.056'],
    ['pll', 'CPU PLL', '1.800'], ['dramcd', 'DRAM CD', '1.650'], ['pch11', 'PCH 1\\.1(?: Voltage|VG)', '1.104'], ['pch15', 'PCH 1\\.5', '1.504'],
    ['standby', 'CPU Standby', '1.048'], ['dmi', 'DMI', '1.000'],
  ] as const).map(([id, name, volt]) => rule(`asus.volt.${id}`, { prompt: `^${name}(?: Voltage)?$`, formTitle: 'monitor' }, computed(`text:${volt} V`), { vendor: 'asus' })),
  rule('asus.power.long', '^Current Long Duration Package Power Limit$', computed('powerLimit:long'), { vendor: 'asus', formatFrom: 'firmware' }),
  rule('asus.power.short', '^Current Short Duration Package Power Limit$', computed('powerLimit:short'), { vendor: 'asus', formatFrom: 'firmware' }),
  rule('asus.power.time', '^Current Package Power Time Window$', computed('powerLimit:time'), { vendor: 'asus', formatFrom: 'firmware' }),
  rule('asus.power.current', '^Current CPU (?:Core\\/Cache|Integrated VR) Current Limit$', computed('powerLimit:current'), { vendor: 'asus', formatFrom: 'firmware' }),
  rule('asus.llc', '^Current CPU Load-line Calibration$', computed('text:LEVEL 3'), { vendor: 'asus', formatFrom: 'firmware' }),
  rule('asus.ln2', '^LN2 Mode$', computed('keep'), { vendor: 'asus' }),
];

/** Numbers without a space, as on F12 pictures of Z77X-UP7 (docs/pack-gigabyte-old.md). */
const GIGABYTE_SKIN: Scope = { vendor: 'gigabyte', family: '^gigabyte-(?:z77|z97|flat)$', formatFrom: 'measured' };

const GIGABYTE: RowRule[] = [
  rule('gigabyte.bios.id', '^BIOS ID$', computed('identity:biosTag'), { vendor: 'gigabyte', formatFrom: 'measured' }),
  rule('gigabyte.skin.cpu.ghz', { prompt: '^CPU Frequency$', formTitle: '^Advanced (?:Frequency|CPU)' }, computed('cpuMHz', '{v/1000:0.00}GHz'), GIGABYTE_SKIN),
  rule('gigabyte.skin.memory.mhz', '^Memory Frequency\\(MHz\\)$', path('memory.speedMTs', '{v:0}MHz'), GIGABYTE_SKIN),
  rule('gigabyte.skin.memory.total', '^Total Memory(?: Size)?$', computed('totalMemoryMB', '{v}MB'), GIGABYTE_SKIN),
  // The setup writes "YES" or "NO". The case of the virtual board stays closed.
  rule('gigabyte.case', '^Case Open$', computed('text:NO'), { vendor: 'gigabyte', formatFrom: 'firmware' }),
  rule('gigabyte.skin.profile.ddr', '^Profile DDR Voltage$', path('voltages.dram', '{v:0.00}V'), GIGABYTE_SKIN),
  rule('gigabyte.skin.profile.vtt', '^Profile VTT Voltage$', path('voltages.vccio', '{v:0.00}V'), GIGABYTE_SKIN),
  ...measured('gigabyte.skin', { mhz: '{v:0.00}MHz', mts: '{v:0.00}MHz', volt: '{v:0.000}V', rpm: '{v} RPM', celsius: '{v:0.0}°C' }, GIGABYTE_SKIN),
  // The information panel names these two clearly. Other pages show the same strings under names that mislead:
  // "Processor Speed" is the string of "BCLK", and "CPU" on a page called "Status" that of the CPU temperature.
  rule('gigabyte.temp.section', { prompt: '^Temperature$', section: '^CPU$' }, path('temperatures.cpu', '{v:0.0} °C'), { vendor: 'gigabyte' }),
  rule('gigabyte.bclk.section', { prompt: '^BCLK$', section: '^CPU$' }, path('cpu.bclkMHz', '{v:0.00}MHz'), GIGABYTE_UI),
  // The page "Status" and the pages of the fans feed the Smart Fan window. The same names are fans elsewhere.
  rule('gigabyte.temp.status', { prompt: '^(?:System ?[12]|PCIE ?[xX](?:16|8|4))$', formTitle: '^Status$' }, path('temperatures.board', '{v:0.0} °C'), { vendor: 'gigabyte' }),
  rule('gigabyte.temp.status.cpu', { prompt: '^CPU(?:_FAN)?$', formTitle: '^Status$' }, path('temperatures.cpu', '{v:0.0} °C'), { vendor: 'gigabyte' }),
  rule('gigabyte.temp.fan.named', { prompt: '^CPU$', formTitle: '^CPU(?: OPT)?$' }, path('temperatures.cpu', '{v:0.0} °C'), { vendor: 'gigabyte' }),
  rule('gigabyte.temp.sysfan.named', { prompt: '^System(?: \\d)?$', formTitle: '^System \\d$' }, path('temperatures.board', '{v:0.0} °C'), { vendor: 'gigabyte' }),
  // Their forms say "Frequency(MHz)", those of DDR5 boards "Frequency(MT/s)".
  ...measured('gigabyte.mhz', { mhz: '{v:0.00}MHz', mts: '{v:0.00}MHz', volt: '{v:0.000} V', rpm: '{v} RPM', celsius: '{v:0.0} °C', dramVolt: '{v:0.000} V' }, { vendor: 'gigabyte', family: '^gigabyte-(?:classic|edge)$', formatFrom: 'measured' }),
  ...measured('gigabyte', { mhz: '{v:0.00}MHz', mts: '{v:0.00}MT/s', volt: '{v:0.000} V', rpm: '{v} RPM', celsius: '{v:0.0} °C', dramVolt: '{v:0.000} V' }, { ...GIGABYTE_UI, formatFrom: 'firmware' }),
  // A number that only displays. Whether it has decimals is not proven.
  rule('gigabyte.memory.mhz', '^Memory Frequency\\(MHz\\)$', path('memory.speedMTs', '{v:0}'), GIGABYTE_UI),
  rule('gigabyte.bclk.host', '^Host Clock Value$', path('cpu.bclkMHz', '{v:0.00}MHz'), GIGABYTE_UI),
  rule('gigabyte.volt.profile.ddr', '^Profile DDR Voltage$', path('voltages.dram', '{v:0.000} V'), GIGABYTE_UI),
  rule('gigabyte.volt.profile.vtt', '^Profile VTT Voltage$', path('voltages.vccio', '{v:0.000} V'), GIGABYTE_UI),
  rule('gigabyte.temp.fanpage', { prompt: '^Temperature$', formTitle: '^CPU[_ ](?:FAN|OPT)$' }, path('temperatures.cpu', '{v:0.0} °C'), { vendor: 'gigabyte' }),
  rule('gigabyte.temp.sysfanpage', { prompt: '^Temperature$', formTitle: '^(?:SYS_|System )FAN' }, path('temperatures.board', '{v:0.0} °C'), { vendor: 'gigabyte' }),
  rule('gigabyte.volt.section', { prompt: '^Voltage$', section: '^CPU$' }, path('voltages.vcore', '{v:0.000} V'), { vendor: 'gigabyte' }),
  rule('gigabyte.memory.total', '^Total Memory$', computed('totalMemoryMB', '{v}MB'), { ...GIGABYTE_UI, formatFrom: 'firmware' }),
];

const MSI_CODE: Scope = { vendor: 'msi', formatFrom: 'firmware' };

const SPD_PAGE = '^(DIMM(?:[A-D][12]|\\d)) Memory SPD$';

const MSI: RowRule[] = [
  ...measured('msi', { mhz: '{v:0}MHz', mts: '{v:0}MT/s', volt: '{v:0.000} V', rpm: '{v} RPM', celsius: '{v:0} °C' }, { vendor: 'msi', formatFrom: 'firmware' }),
  // Formats and the table of CPUID bits behind the "YES" rows: code of the setup module, docs/bindings.md.
  ...([
    ['frequency', '^CPU Frequency$', computed('msiSpecClock')], ['stepping', '^CPU Stepping$', computed('cpuSteppingNumber', '{v}')],
    ['ratio', '^CPU Ratio$', computed('cpuRatio')], ['unlocked', '^Unlocked CPU$', computed('cpuUnlocked')],
    ['l1', '^Cache L1$', computed('msiSpecCache:1')], ['l2', '^Cache L2$', computed('msiSpecCache:2')], ['l3', '^Cache L3$', computed('msiSpecCache:3')],
  ] as const).map(([id, prompt, value]) => rule(`msi.cpu.${id}.spec`, { prompt, formTitle: '^CPU Specifications$' }, value, MSI_CODE)),
  rule('msi.cpu.vid', { prompt: '^(?:Current )?Core VID$', formTitle: '^CPU Specifications$' }, computed('msiSpecVid'), MSI_CODE),
  rule('msi.cpu.name.spec', { prompt: '^N\\/A$', formTitle: '^CPU Specifications$' }, path('cpu.model'), MSI_CODE),
  rule('msi.cpu.ratio.status', { prompt: '^Ratio Status$', formTitle: '^CPU Specifications$' }, computed('text:Unlocked'), MSI_CODE),
  ...(['P', 'E'] as const).flatMap((k) => ([['l1', 'L1 Cache', '{v} KB'], ['l2', 'L2 Cache', '{v} KB'], ['cores', 'Number', '{v}']] as const)
    .map(([what, prompt, format]) => rule(`msi.cpu.${k}.${what}`, `^${k}-Core ${prompt}$`, computed(`cpuCluster:${k.toLowerCase()}:${what}`, format), MSI_CODE))),
  ...([
    ['mmx', '^MMX'], ['sse', '^SSE Extensions$'], ['sse2', '^SSE2 '], ['sse3', '^SSE3 '], ['sse4', '^SSE4 '], ['pse', '^Page Size Extensions?'], ['pat', '^Page Attribute Table'],
    ['c1e', '^C1E$'], ['nx', '^NX bit$'], ['tm2', '^TM2$'], ['vt', '^Intel\\(R\\) VT$'], ['x64', '^Intel\\(R\\) 64 Architecture$'], ['eist', '^Intel\\(R\\) EIST$'],
    ['ht', '^Hyper-Threading(?: Technology)?$'], ['turbo', '^Intel Turbo Boost Technology$'], ['cpb', '^Core Performance Boost$'], ['3dnow', '^3D-NOW$'], ['svm', '^(?:SVM|Secure Virtual Machine)$'],
  ] as const).map(([id, prompt]) => rule(`msi.cpu.feature.${id}`, { prompt, formTitle: '^CPU Technology Support$' }, computed(`cpuFeature:${id}`), MSI_CODE)),
  // Click BIOS 4, as in screenshots of a Z87-G45 Gaming: "35 x 100.00 MHz", "1600 MHz".
  rule('msi.old.cpu.current', '^Current CPU Frequency$', computed('ratioClock'), { vendor: 'msi', family: '^msi-gse', formatFrom: 'measured' }),
  rule('msi.old.dram.current', '^Current DRAM Frequency$', path('memory.speedMTs', '{v:0} MHz'), { vendor: 'msi', family: '^msi-gse', formatFrom: 'measured' }),
  rule('msi.old.ring', '^(?:Current|Adjusted) Ring Frequency$', computed('cpuBaseMHz', '{v:0} MHz'), { vendor: 'msi', family: '^msi-gse', formatFrom: 'measured' }),
  rule('msi.ring', '^Adjusted Ring Frequency$', computed('cacheMHz', '{v:0}MHz'), MSI_CODE),
  rule('msi.gt', '^Adjusted GT Frequency$', computed('igpuMHz', '{v:0}MHz'), MSI_CODE),
  rule('msi.old.vcore', '^Current CPU Core Voltage$', path('voltages.vcore', '{v:0.000} V'), { vendor: 'msi' }),
  rule('msi.old.vdram', '^Current DRAM Voltage$', path('voltages.dram', '{v:0.000} V'), { vendor: 'msi' }),
  rule('msi.cpu.id', '^CPUID\\/MicroCode$', computed('cpuidMicrocode'), { vendor: 'msi' }),
  rule('msi.cpu.l1', '^L1 Cache$', computed('l1TotalKB', '{v} KB'), { vendor: 'msi' }),
  rule('msi.cpu.l2', '^(?:L2 Cache|Cache Size)$', path('cpu.cacheL2KB', '{v} KB'), { vendor: 'msi' }),
  rule('msi.cpu.l3', '^L3 Cache(?: Size)?$', path('cpu.cacheL3KB', '{v} KB'), { vendor: 'msi' }),
  rule('msi.cpu.stepping', '^Stepping ID$', computed('cpuSteppingId'), { vendor: 'msi' }),
  rule('msi.fan.slot', '^Fan(\\d) Speed$', computed('keep'), { vendor: 'msi' }),
  rule('msi.sata', '^SATA(?:_?A)?_?(\\d)$', computed('sataFull:SATA_$1'), { vendor: 'msi' }),
  rule('msi.m2', '^M2_(\\d)$', computed('m2:$1'), { vendor: 'msi' }),
  ...([['part', '^Part Number$', 'part'], ['maker', '^Manufacture$', 'manufacturer'], ['type', '^Memory Type$', 'type'], ['size', '^SDRAM Size$', 'sizeMB']] as const).map(([id, prompt, field]) =>
    rule(`msi.spd.${id}`, { prompt, formTitle: SPD_PAGE }, computed(`slot:${field}:$1`, field === 'sizeMB' ? '{v} MB' : undefined), { vendor: 'msi' })),
  rule('msi.spd.bandwidth', { prompt: '^Max Bandwidth$', formTitle: SPD_PAGE }, computed('spd:bandwidth:$1'), MSI_CODE),
  rule('msi.spd.cycle', { prompt: '^SDRAM Cycle Time$', formTitle: SPD_PAGE }, computed('spd:tCK:$1'), MSI_CODE),
  rule('msi.spd.timing', { prompt: '^DRAM (t\\w+)$', formTitle: SPD_PAGE }, computed('spd:$1:$2'), MSI_CODE),
];

const ASROCK: RowRule[] = [
  ...measured('asrock', { mhz: '{v:0} MHz', mts: '{v:0} MHz', volt: '{v:0.000} V', rpm: '{v} RPM', celsius: '{v:0} °C' }, { vendor: 'asrock' }),
  // The file holds "1600MHz" and "1333MHz", which the driver replaces.
  rule('asrock.target.cpu', '^Target CPU(?: Turbo)? Speed$', computed('cpuMHz', '{v:0}MHz'), { vendor: 'asrock' }),
  rule('asrock.target.cache', '^Target CPU Cache Speed$', computed('cacheMHz', '{v:0}MHz'), { vendor: 'asrock' }),
  rule('asrock.target.dram', '^Target Memory Speed$', path('memory.speedMTs', '{v:0}MHz'), { vendor: 'asrock' }),
];

const GENERIC_MEASURED = measured('generic', { mhz: '{v:0} MHz', mts: '{v:0} MHz', volt: '{v:0.000} V', rpm: '{v} RPM', celsius: '{v:0} °C' }, {});

/** All rules shipped with the app. */
export const DEFAULT_RULES: readonly RowRule[] = [...ASUS, ...GIGABYTE, ...MSI, ...ASROCK, ...CLOCK, ...GENERIC, ...GENERIC_MEASURED];
