import type { FirmwareModel } from '@aptio/contracts';
import { SyntheticModel, X } from './synthetic.ts';
import type { OptionSpec } from './synthetic.ts';

/**
 * A test aid, not a product feature: every row kind and condition in one small invented setup.
 * It must never be shown as if it came from a firmware file.
 */
export function buildDemoModel(): FirmwareModel {
  const m = new SyntheticModel('Synthetic test firmware', ['en-US', 'de-DE']);
  const s = m.formSet('00000001-0000-4000-8000-000000000001', ['Synthetic setup', 'Synthetisches Setup'], { classGuids: ['93039971-8545-4B04-B45E-32EB8326040E'] });
  const nv = s.store('DemoSetup', 256);
  const vendor = s.store('DemoVendor', 16, { guid: 'BBBBBBBB-0000-4000-8000-000000000002', defaults: { standard: Uint8Array.of(2, 45, 0, 1), manufacturing: Uint8Array.of(0, 60, 0, 0), source: 'StdDefaults' } });
  const network = '00000002-0000-4000-8000-000000000002';

  const off: OptionSpec = [0, ['Disabled', 'Deaktiviert']];
  const on: OptionSpec = [1, ['Enabled', 'Aktiviert']];
  const auto: OptionSpec = [2, ['Auto', 'Automatisch']];
  let at = 0;
  /** Next free byte range in the main store. */
  const here = (width: 1 | 2 | 4 | 8 = 1): { store: string; offset: number; width: 1 | 2 | 4 | 8 } => {
    const offset = Math.ceil(at / width) * width;
    at = offset + width;
    return { store: nv, offset, width };
  };

  // ---- Main
  const main = s.form(0x1000, ['Main', 'Übersicht']);
  main.subtitle(['Board information', 'Informationen zur Platine']);
  main.text(['Firmware vendor', 'Hersteller der Firmware'], 'Synthetic');
  main.text(['Firmware version', 'Version der Firmware'], '0.0 test');
  main.text(['Processor name', 'Name des Prozessors'], ' ', { help: ['Filled in at run time.', 'Wird zur Laufzeit gefüllt.'] });
  main.text(['Processor frequency', 'Prozessortakt'], 'N/A');
  main.text(['Total memory', 'Gesamter Speicher'], ' ');
  main.text(['Memory frequency', 'Speichertakt'], ' ');
  main.subtitle('');
  main.oneOf(['Example language', 'Beispielsprache'], [[0, 'English'], [1, 'Deutsch']], { ...here(), standard: 0, help: ['An ordinary option list. It does not switch the language.', 'Eine gewöhnliche Auswahl. Sie schaltet die Sprache nicht um.'] });
  main.question('date', ['System date', 'Systemdatum'], { help: ['Sets the date.', 'Stellt das Datum ein.'] });
  main.question('time', ['System time', 'Systemzeit'], { help: ['Sets the time.', 'Stellt die Uhrzeit ein.'] });
  main.string(['Asset label', 'Inventarname'], 0, 16, { store: nv, offset: 192, standard: 'TEST-01', help: ['Up to 16 characters.', 'Bis zu 16 Zeichen.'] });

  // ---- Advanced
  const advanced = s.form(0x2000, ['Advanced', 'Erweitert']);
  advanced.subtitle(['Advanced settings', 'Erweiterte Einstellungen']);
  advanced.ref(['Processor settings', 'Prozessor'], { formId: 0x2100 }, { help: ['Cores, ratios and limits.', 'Kerne, Multiplikatoren und Grenzen.'] });
  advanced.ref(['Memory settings', 'Speicher'], { formId: 0x2200 }, { help: ['Speed, timings and voltage.', 'Takt, Timings und Spannung.'] });
  advanced.ref(['Storage settings', 'Laufwerke'], { formId: 0x2300 }, { help: ['Ports and drives.', 'Anschlüsse und Laufwerke.'] });
  advanced.ref(['Network settings', 'Netzwerk'], { formId: 0x5000, formSetGuid: network }, { help: ['A menu of another module.', 'Ein Menü eines anderen Moduls.'] });
  const expert = advanced.oneOf(['Expert options', 'Expertenoptionen'], [off, on], { ...here(), standard: 0, help: ['Shows more rows on this page.', 'Zeigt mehr Zeilen auf dieser Seite.'] });
  advanced.ref(['Expert settings', 'Experteneinstellungen'], { formId: 0x2400 }, { suppressIf: [X.eq(expert, 0)], help: ['Visible while expert options are enabled.', 'Sichtbar, solange die Expertenoptionen an sind.'] });
  advanced.oneOf(['Factory switch', 'Werksschalter'], [off, on], { ...here(), standard: 0, suppressIf: [X.always], help: ['Always hidden.', 'Immer versteckt.'] });
  advanced.oneOf(['Service switch', 'Serviceschalter'], [off, on], { ...here(), standard: 1, access: { raw: 0x01, shown: false }, help: ['Hidden by its access level.', 'Durch die Zugriffsstufe versteckt.'] });
  advanced.oneOf(['Uncertain switch', 'Ungewisser Schalter'], [off, on], { ...here(), standard: 0, suppressIf: [X.unknown], help: ['Its condition uses an unknown opcode.', 'Seine Bedingung nutzt einen unbekannten Opcode.'] });

  const cpu = s.form(0x2100, ['Processor settings', 'Prozessor']);
  cpu.text(['Current ratio', 'Aktueller Multiplikator'], ' ');
  cpu.text(['Processor temperature', 'Prozessortemperatur'], 'N/A');
  const ratioMode = cpu.oneOf(['Ratio mode', 'Multiplikatormodus'], [auto, [3, ['Manual', 'Manuell']]], { ...here(), standard: 2, help: ['Manual unlocks the ratio.', 'Manuell gibt den Multiplikator frei.'] });
  cpu.numeric(['Processor ratio', 'Prozessormultiplikator'], { min: 8, max: 63, step: 1 }, { ...here(), standard: 40, failsafe: 36, grayOutIf: [X.eq(ratioMode, 2)], help: ['Range 8 to 63. Needs manual mode.', 'Bereich 8 bis 63. Braucht den manuellen Modus.'] });
  cpu.numeric(['Reference clock (x 0.01 MHz)', 'Referenztakt (x 0,01 MHz)'], { min: 8000, max: 20000, step: 25 }, { ...here(2), standard: 10000, help: ['Steps of 25.', 'Schritte von 25.'] });
  cpu.numeric(['Voltage offset (mV)', 'Spannungsversatz (mV)'], { min: -200, max: 200, step: 5 }, { ...here(2), standard: 0, help: ['Negative values lower the voltage.', 'Negative Werte senken die Spannung.'] }, 'signed');
  const cores = cpu.oneOf(['Active cores', 'Aktive Kerne'], [[0, ['All', 'Alle']], [1, '1'], [2, '2'], [4, '4'], [8, '8']], { ...here(), standard: 0, help: ['Number of cores in use.', 'Zahl der genutzten Kerne.'] });
  cpu.oneOf(['Threads per core', 'Threads pro Kern'], [[1, '1'], [2, '2', [X.eq(cores, 1)]]], { ...here(), standard: 2, help: ['Two threads are not offered with one core.', 'Mit einem Kern gibt es keine zwei Threads.'] });
  const saving = { store: nv, offset: 32, width: 1 as const };
  cpu.oneOf(['Sleep state A', 'Schlafzustand A'], [off, on], { ...saving, bitOffset: 0, bitWidth: 1, standard: 1, help: ['Bit 0 of a shared byte.', 'Bit 0 eines gemeinsamen Bytes.'] });
  cpu.oneOf(['Sleep state B', 'Schlafzustand B'], [off, on, auto], { ...saving, bitOffset: 1, bitWidth: 2, standard: 2, help: ['Bits 1 and 2 of the same byte.', 'Bits 1 und 2 desselben Bytes.'] });
  cpu.numeric(['Sleep mask', 'Schlafmaske'], { min: 0, max: 255, step: 1 }, { ...saving, standard: 5, help: ['The whole shared byte.', 'Das ganze gemeinsame Byte.'] }, 'hex');
  cpu.numeric(['Feature mask', 'Funktionsmaske'], { min: 0, max: 2 ** 64, step: 1 }, { store: nv, offset: 40, width: 8, standard: '18446744073709551615', help: ['A 64-bit value.', 'Ein 64-Bit-Wert.'] }, 'hex');

  const memory = s.form(0x2200, ['Memory settings', 'Speicher']);
  const profile = memory.oneOf(['Memory profile', 'Speicherprofil'], [off, [1, ['Profile 1', 'Profil 1']], [2, ['Profile 2', 'Profil 2']]], { ...here(), standard: 0, help: ['Loads a speed profile.', 'Lädt ein Taktprofil.'] });
  memory.oneOf(['Memory speed', 'Speichertakt'], [[0, ['Auto', 'Automatisch']], [32, '3200 MT/s'], [48, '4800 MT/s'], [56, '5600 MT/s'], [60, '6000 MT/s'], [64, '6400 MT/s']], { ...here(), standard: 0, grayOutIf: [X.not(X.eq(profile, 0))], help: ['Fixed while a profile is active.', 'Fest, solange ein Profil aktiv ist.'] });
  const cl = memory.numeric(['CAS latency', 'CAS-Latenz'], { min: 10, max: 64, step: 2 }, { ...here(), standard: 40, help: ['Even values from 10 to 64.', 'Gerade Werte von 10 bis 64.'] });
  memory.numeric(['Row active time', 'Zeilen-Aktivzeit'], { min: 20, max: 126, step: 1 }, {
    ...here(), standard: 76, help: ['Not below the CAS latency.', 'Nicht unter der CAS-Latenz.'],
    validators: [{ kind: 'inconsistentIf', condition: [{ op: 'this' }, { op: 'questionRef1', questionId: cl.questionId }, { op: 'lessThan' }], message: ['Row active time must not be below the CAS latency.', 'Die Zeilen-Aktivzeit darf nicht unter der CAS-Latenz liegen.'] }],
  });
  memory.numeric(['Memory voltage (mV)', 'Speicherspannung (mV)'], { min: 1100, max: 1600, step: 10 }, {
    ...here(2), standard: 1100, help: ['Values above 1500 are not saved.', 'Werte über 1500 werden nicht gespeichert.'],
    validators: [{ kind: 'noSubmitIf', condition: [{ op: 'this' }, { op: 'uint', value: 1500 }, { op: 'greaterThan' }], message: ['The memory voltage is too high to save.', 'Die Speicherspannung ist zum Speichern zu hoch.'] }],
  });
  memory.checkbox(['Fast start', 'Schnellstart'], { ...here(), standard: true, help: ['A checkbox.', 'Ein Kontrollkästchen.'] });

  const storage = s.form(0x2300, ['Storage settings', 'Laufwerke']);
  const controller = storage.oneOf(['Drive controller', 'Laufwerkscontroller'], [off, on], { ...here(), standard: 1, help: ['Switches the port rows on and off.', 'Schaltet die Anschlusszeilen ein und aus.'] });
  for (let port = 1; port <= 4; port++) {
    storage.text([`Port ${port}`, `Anschluss ${port}`], [port === 1 ? ' ' : 'Empty', port === 1 ? ' ' : 'Leer'], { suppressIf: [X.eq(controller, 0)] });
    storage.oneOf([`Port ${port} hot plug`, `Anschluss ${port} Hot-Plug`], [off, on], { ...here(), standard: 0, suppressIf: [X.eq(controller, 0)], help: ['Allows changing the drive while running.', 'Erlaubt den Wechsel im Betrieb.'] });
  }

  const more = s.form(0x2400, ['Expert settings', 'Experteneinstellungen']);
  for (let i = 1; i <= 24; i++) {
    more.numeric([`Tuning value ${i}`, `Feinwert ${i}`], { min: 0, max: 255, step: 1 }, { store: nv, offset: 64 + i, standard: i, help: ['One of many rows, for scrolling.', 'Eine von vielen Zeilen, zum Scrollen.'] }, i % 4 === 0 ? 'hex' : 'dec');
  }
  more.oneOf(['Debug output', 'Debug-Ausgabe'], [off, on], { ...here(), standard: 0, disableIf: [X.eq(ratioMode, 2)], help: ['Decided once, when setup starts.', 'Einmal entschieden, beim Start des Setups.'] });

  // ---- Monitor
  const monitor = s.form(0x3000, ['Monitor', 'Überwachung']);
  monitor.subtitle(['Temperatures and fans', 'Temperaturen und Lüfter']);
  for (const row of [['Processor temperature', 'Prozessortemperatur'], ['Board temperature', 'Platinentemperatur'], ['Processor fan speed', 'Drehzahl Prozessorlüfter'], ['Case fan 1 speed', 'Drehzahl Gehäuselüfter 1'], ['Core voltage', 'Kernspannung']]) {
    monitor.text(row, 'N/A');
  }
  monitor.oneOf(['Fan profile', 'Lüfterprofil'], [[0, ['Silent', 'Leise']], [1, ['Standard', 'Standard']], [2, ['Performance', 'Leistung']], [3, ['Full speed', 'Volle Drehzahl']]], { store: vendor, offset: 0, standard: 1, help: ['Its default comes from the default variable.', 'Der Standardwert kommt aus der Standardvariable.'] });
  monitor.numeric(['Fan minimum (%)', 'Lüfterminimum (%)'], { min: 0, max: 100, step: 5 }, { store: vendor, offset: 1, standard: 20, help: ['Steps of 5.', 'Schritte von 5.'] });

  // ---- Boot
  const boot = s.form(0x4000, ['Boot', 'Start']);
  boot.numeric(['Setup prompt timeout', 'Wartezeit für Setup'], { min: 0, max: 65535, step: 1 }, { ...here(2), standard: 1, help: ['Seconds to wait for the setup key.', 'Sekunden, in denen auf die Setup-Taste gewartet wird.'] });
  boot.oneOf(['Number lock', 'Num-Taste'], [off, on], { ...here(), standard: 1, help: ['State of the number pad after start.', 'Zustand des Ziffernblocks nach dem Start.'] });
  boot.oneOf(['Full-screen logo', 'Vollbildlogo'], [off, on], { ...here(), standard: 1 });
  boot.orderedList(['Boot order', 'Startreihenfolge'], [[1, ['Solid-state drive', 'SSD']], [2, ['Hard disk', 'Festplatte']], [3, ['USB device', 'USB-Gerät']], [4, ['Network', 'Netzwerk']]], { store: nv, offset: 112, help: ['The first entry is tried first.', 'Der erste Eintrag wird zuerst versucht.'] });

  // ---- Security
  const security = s.form(0x4800, ['Security', 'Sicherheit']);
  security.text(['Minimum length', 'Mindestlänge'], '3');
  security.text(['Maximum length', 'Höchstlänge'], '20');
  security.password(['Administrator password', 'Administratorkennwort'], 3, 20, { help: ['For show only. Do not enter a real password.', 'Nur zur Ansicht. Kein echtes Kennwort eingeben.'] });
  security.password(['User password', 'Benutzerkennwort'], 3, 20, { help: ['For show only. Do not enter a real password.', 'Nur zur Ansicht. Kein echtes Kennwort eingeben.'] });
  security.oneOf(['Trusted start', 'Vertrauenswürdiger Start'], [off, on], { ...here(), standard: 1, readOnly: true, help: ['Read only.', 'Nur lesbar.'] });

  // ---- Exit
  const exit = s.form(0x4900, ['Save & Exit', 'Speichern & Beenden']);
  exit.question('action', ['Save changes and reset', 'Änderungen speichern und neu starten'], { help: ['Saves and restarts.', 'Speichert und startet neu.'] });
  exit.question('action', ['Discard changes and exit', 'Änderungen verwerfen und beenden'], { help: ['Leaves without saving.', 'Beendet ohne Speichern.'] });
  exit.question('resetButton', ['Restore defaults', 'Standardwerte laden'], { help: ['Loads the default values.', 'Lädt die Standardwerte.'] });

  // ---- A second module
  const n = m.formSet(network, ['Network', 'Netzwerk']);
  const net = n.store('DemoNetwork', 8);
  const stack = n.form(0x5000, ['Network settings', 'Netzwerk']);
  const nic = stack.checkbox(['Network start', 'Netzwerkstart'], { store: net, offset: 0, standard: false, help: ['Enables the rows below.', 'Aktiviert die Zeilen darunter.'] });
  stack.oneOf(['Protocol', 'Protokoll'], [[0, 'IPv4'], [1, 'IPv6'], [2, ['Both', 'Beide']]], { store: net, offset: 1, standard: 2, grayOutIf: [X.eq(nic, 0)], help: ['Address family used for the start.', 'Adressfamilie für den Start.'] });
  stack.numeric(['Wait time', 'Wartezeit'], { min: 0, max: 30, step: 1 }, { store: net, offset: 2, standard: 5, grayOutIf: [X.eq(nic, 0)] });
  stack.ref(['Back to processor settings', 'Zurück zum Prozessor'], { formId: 0x2100, formSetGuid: s.formSet.guid }, { help: ['A link into another form set.', 'Ein Verweis in einen anderen Formularsatz.'] });

  for (const form of [main, advanced, monitor, boot, security, exit]) m.tab(form);
  return m.build();
}
