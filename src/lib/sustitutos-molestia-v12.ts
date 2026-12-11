// Generado desde supabase/seed_data/Enciclopedia_Ejercicios_GOZS_BASE_MAESTRA_v1.2_saneada_v2.json (GOZS-1391).
// 58 reglas activas de sustitutos_por_molestia (alineadas a cuidar_molestia) + 11 avisos_por_bloque.

export interface ReglaSustitutoMolestia {
  bloque_num: number;
  bloque: string;
  zona_molestia: string;
  opciones_codigos: readonly string[];
}

export interface AvisoBloqueCatalogo {
  bloque_num: number;
  bloque: string;
  aviso: string;
}

export const SUSTITUTOS_MOLESTIA_V12: readonly ReglaSustitutoMolestia[] = [
  {
    "bloque_num": 1,
    "bloque": "Bisagra de cadera",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "BC47",
      "BC63",
      "BC64",
      "BC40",
      "BC23"
    ]
  },
  {
    "bloque_num": 1,
    "bloque": "Bisagra de cadera",
    "zona_molestia": "Rodilla",
    "opciones_codigos": [
      "BC40",
      "BC46",
      "BC20",
      "BC81",
      "BC91"
    ]
  },
  {
    "bloque_num": 1,
    "bloque": "Bisagra de cadera",
    "zona_molestia": "Isquiosurales",
    "opciones_codigos": [
      "BC72",
      "BC95",
      "BC40",
      "BC47",
      "BC91"
    ]
  },
  {
    "bloque_num": 1,
    "bloque": "Bisagra de cadera",
    "zona_molestia": "Agarre",
    "opciones_codigos": [
      "BC46",
      "BC47",
      "BC40",
      "BC64",
      "BC81"
    ]
  },
  {
    "bloque_num": 1,
    "bloque": "Bisagra de cadera",
    "zona_molestia": "Cadera",
    "opciones_codigos": [
      "BC63",
      "BC64",
      "BC81",
      "BC91",
      "BC40"
    ]
  },
  {
    "bloque_num": 2,
    "bloque": "Rodilla dominante",
    "zona_molestia": "Rodilla",
    "opciones_codigos": [
      "RD140",
      "RD07",
      "RD41",
      "RD01",
      "RD04"
    ]
  },
  {
    "bloque_num": 2,
    "bloque": "Rodilla dominante",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "RD41",
      "RD43",
      "RD10",
      "RD60",
      "RD51"
    ]
  },
  {
    "bloque_num": 2,
    "bloque": "Rodilla dominante",
    "zona_molestia": "Cadera",
    "opciones_codigos": [
      "RD51",
      "RD140",
      "RD43",
      "RD60",
      "RD90"
    ]
  },
  {
    "bloque_num": 2,
    "bloque": "Rodilla dominante",
    "zona_molestia": "Tobillo",
    "opciones_codigos": [
      "RD04",
      "RD45",
      "RD51",
      "RD40",
      "RD97"
    ]
  },
  {
    "bloque_num": 3,
    "bloque": "Empuje (horizontal y vertical)",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "EH42",
      "EH47",
      "EV20",
      "EH57",
      "EV08"
    ]
  },
  {
    "bloque_num": 3,
    "bloque": "Empuje (horizontal y vertical)",
    "zona_molestia": "Codo",
    "opciones_codigos": [
      "EH57",
      "EH42",
      "EH55",
      "EH53",
      "EV08"
    ]
  },
  {
    "bloque_num": 3,
    "bloque": "Empuje (horizontal y vertical)",
    "zona_molestia": "Muñeca",
    "opciones_codigos": [
      "EH24",
      "EH57",
      "EH55",
      "EV08",
      "EV20"
    ]
  },
  {
    "bloque_num": 3,
    "bloque": "Empuje (horizontal y vertical)",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "EH57",
      "EV01",
      "EV08",
      "EH47",
      "EH58"
    ]
  },
  {
    "bloque_num": 4,
    "bloque": "Tracción (vertical y horizontal)",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "TV18",
      "TV14",
      "TH13",
      "TH15",
      "TH19"
    ]
  },
  {
    "bloque_num": 4,
    "bloque": "Tracción (vertical y horizontal)",
    "zona_molestia": "Codo",
    "opciones_codigos": [
      "TV51",
      "TV14",
      "TV18",
      "TH13",
      "TH15"
    ]
  },
  {
    "bloque_num": 4,
    "bloque": "Tracción (vertical y horizontal)",
    "zona_molestia": "Muñeca",
    "opciones_codigos": [
      "TV09",
      "TV18",
      "TH01",
      "TH15",
      "TH19"
    ]
  },
  {
    "bloque_num": 4,
    "bloque": "Tracción (vertical y horizontal)",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "TH13",
      "TH14",
      "TH15",
      "TH19",
      "TV14"
    ]
  },
  {
    "bloque_num": 4,
    "bloque": "Tracción (vertical y horizontal)",
    "zona_molestia": "Agarre",
    "opciones_codigos": [
      "TV18",
      "TH15",
      "TH13",
      "TH19",
      "TV13"
    ]
  },
  {
    "bloque_num": 5,
    "bloque": "Core y zona media",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "CR01",
      "CR02",
      "CR49",
      "CR28",
      "CR38"
    ]
  },
  {
    "bloque_num": 5,
    "bloque": "Core y zona media",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "CR03",
      "CR44",
      "CR52",
      "CR57",
      "CR45"
    ]
  },
  {
    "bloque_num": 5,
    "bloque": "Core y zona media",
    "zona_molestia": "Muñeca",
    "opciones_codigos": [
      "CR10",
      "CR38",
      "CR04",
      "CR29",
      "CR53"
    ]
  },
  {
    "bloque_num": 5,
    "bloque": "Core y zona media",
    "zona_molestia": "Cuello",
    "opciones_codigos": [
      "CR10",
      "CR29",
      "CR38",
      "CR44",
      "CR57"
    ]
  },
  {
    "bloque_num": 5,
    "bloque": "Core y zona media",
    "zona_molestia": "Cadera / flexores",
    "opciones_codigos": [
      "CR01",
      "CR10",
      "CR29",
      "CR38",
      "CR51"
    ]
  },
  {
    "bloque_num": 6,
    "bloque": "Bíceps, tríceps y hombros",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "BI14",
      "BI21",
      "TR02",
      "TR14",
      "HO25"
    ]
  },
  {
    "bloque_num": 6,
    "bloque": "Bíceps, tríceps y hombros",
    "zona_molestia": "Codo",
    "opciones_codigos": [
      "BI23",
      "BI26",
      "TR05",
      "TR26",
      "HO06"
    ]
  },
  {
    "bloque_num": 6,
    "bloque": "Bíceps, tríceps y hombros",
    "zona_molestia": "Muñeca",
    "opciones_codigos": [
      "BI21",
      "BI23",
      "TR02",
      "TR05",
      "HO06"
    ]
  },
  {
    "bloque_num": 6,
    "bloque": "Bíceps, tríceps y hombros",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "BI14",
      "BI05",
      "TR14",
      "HO03",
      "HO15"
    ]
  },
  {
    "bloque_num": 6,
    "bloque": "Bíceps, tríceps y hombros",
    "zona_molestia": "Cuello",
    "opciones_codigos": [
      "BI14",
      "TR02",
      "HO15",
      "HO17",
      "HO25"
    ]
  },
  {
    "bloque_num": 7,
    "bloque": "Accesorios de tren inferior",
    "zona_molestia": "Tendón de Aquiles",
    "opciones_codigos": [
      "AI10",
      "AI09",
      "AI11",
      "AI17",
      "AI24"
    ]
  },
  {
    "bloque_num": 7,
    "bloque": "Accesorios de tren inferior",
    "zona_molestia": "Tobillo",
    "opciones_codigos": [
      "AI17",
      "AI22",
      "AI23",
      "AI24",
      "AI27"
    ]
  },
  {
    "bloque_num": 7,
    "bloque": "Accesorios de tren inferior",
    "zona_molestia": "Ingle / aductor",
    "opciones_codigos": [
      "AI29",
      "AI30",
      "AI35",
      "AI42",
      "AI48"
    ]
  },
  {
    "bloque_num": 7,
    "bloque": "Accesorios de tren inferior",
    "zona_molestia": "Rodilla",
    "opciones_codigos": [
      "AI06",
      "AI11",
      "AI18",
      "AI33",
      "AI48"
    ]
  },
  {
    "bloque_num": 7,
    "bloque": "Accesorios de tren inferior",
    "zona_molestia": "Cadera",
    "opciones_codigos": [
      "AI29",
      "AI42",
      "AI47",
      "AI57",
      "AI64"
    ]
  },
  {
    "bloque_num": 7,
    "bloque": "Accesorios de tren inferior",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "AI06",
      "AI11",
      "AI33",
      "AI48",
      "AI57"
    ]
  },
  {
    "bloque_num": 8,
    "bloque": "Potencia, balísticos y pliometría",
    "zona_molestia": "Rodilla",
    "opciones_codigos": [
      "PO02",
      "PO03",
      "PO39",
      "PO41",
      "PO55"
    ]
  },
  {
    "bloque_num": 8,
    "bloque": "Potencia, balísticos y pliometría",
    "zona_molestia": "Tendón de Aquiles",
    "opciones_codigos": [
      "PO02",
      "PO12",
      "PO39",
      "PO41",
      "PO47"
    ]
  },
  {
    "bloque_num": 8,
    "bloque": "Potencia, balísticos y pliometría",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "PO21",
      "PO39",
      "PO41",
      "PO53",
      "PO66"
    ]
  },
  {
    "bloque_num": 8,
    "bloque": "Potencia, balísticos y pliometría",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "PO02",
      "PO20",
      "PO25",
      "PO59",
      "PO65"
    ]
  },
  {
    "bloque_num": 8,
    "bloque": "Potencia, balísticos y pliometría",
    "zona_molestia": "Isquiosurales",
    "opciones_codigos": [
      "PO21",
      "PO39",
      "PO47",
      "PO53",
      "PO63"
    ]
  },
  {
    "bloque_num": 8,
    "bloque": "Potencia, balísticos y pliometría",
    "zona_molestia": "Tobillo",
    "opciones_codigos": [
      "PO02",
      "PO12",
      "PO39",
      "PO41",
      "PO47"
    ]
  },
  {
    "bloque_num": 9,
    "bloque": "Acarreos y locomoción",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "AC39",
      "AC35",
      "AC41",
      "AC14",
      "AC46"
    ]
  },
  {
    "bloque_num": 9,
    "bloque": "Acarreos y locomoción",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "AC01",
      "AC03",
      "AC13",
      "AC39",
      "AC41"
    ]
  },
  {
    "bloque_num": 9,
    "bloque": "Acarreos y locomoción",
    "zona_molestia": "Muñeca",
    "opciones_codigos": [
      "AC09",
      "AC10",
      "AC19",
      "AC39",
      "AC41"
    ]
  },
  {
    "bloque_num": 9,
    "bloque": "Acarreos y locomoción",
    "zona_molestia": "Rodilla",
    "opciones_codigos": [
      "AC39",
      "AC01",
      "AC13",
      "AC27",
      "AC44"
    ]
  },
  {
    "bloque_num": 9,
    "bloque": "Acarreos y locomoción",
    "zona_molestia": "Agarre",
    "opciones_codigos": [
      "AC09",
      "AC19",
      "AC35",
      "AC39",
      "AC41"
    ]
  },
  {
    "bloque_num": 9,
    "bloque": "Acarreos y locomoción",
    "zona_molestia": "Tobillo",
    "opciones_codigos": [
      "AC12",
      "AC14",
      "AC33",
      "AC44",
      "AC50"
    ]
  },
  {
    "bloque_num": 10,
    "bloque": "Movilidad, prehab y flexibilidad",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "MO14",
      "MO04",
      "MO05",
      "MO36",
      "MO47"
    ]
  },
  {
    "bloque_num": 10,
    "bloque": "Movilidad, prehab y flexibilidad",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "MO15",
      "MO19",
      "MO24",
      "MO05",
      "MO72"
    ]
  },
  {
    "bloque_num": 10,
    "bloque": "Movilidad, prehab y flexibilidad",
    "zona_molestia": "Rodilla",
    "opciones_codigos": [
      "MO36",
      "MO47",
      "MO56",
      "MO59",
      "MO67"
    ]
  },
  {
    "bloque_num": 10,
    "bloque": "Movilidad, prehab y flexibilidad",
    "zona_molestia": "Cadera",
    "opciones_codigos": [
      "MO14",
      "MO36",
      "MO47",
      "MO59",
      "MO70"
    ]
  },
  {
    "bloque_num": 10,
    "bloque": "Movilidad, prehab y flexibilidad",
    "zona_molestia": "Cuello",
    "opciones_codigos": [
      "MO12",
      "MO13",
      "MO15",
      "MO05",
      "MO72"
    ]
  },
  {
    "bloque_num": 10,
    "bloque": "Movilidad, prehab y flexibilidad",
    "zona_molestia": "Muñeca",
    "opciones_codigos": [
      "MO02",
      "MO05",
      "MO15",
      "MO31",
      "MO60"
    ]
  },
  {
    "bloque_num": 11,
    "bloque": "Acondicionamiento y cardio",
    "zona_molestia": "Rodilla",
    "opciones_codigos": [
      "CA10",
      "CA13",
      "CA44",
      "CA30",
      "CA16"
    ]
  },
  {
    "bloque_num": 11,
    "bloque": "Acondicionamiento y cardio",
    "zona_molestia": "Tendón de Aquiles",
    "opciones_codigos": [
      "CA05",
      "CA01",
      "CA13",
      "CA30",
      "CA44"
    ]
  },
  {
    "bloque_num": 11,
    "bloque": "Acondicionamiento y cardio",
    "zona_molestia": "Espalda baja",
    "opciones_codigos": [
      "CA05",
      "CA16",
      "CA19",
      "CA30",
      "CA10"
    ]
  },
  {
    "bloque_num": 11,
    "bloque": "Acondicionamiento y cardio",
    "zona_molestia": "Hombro",
    "opciones_codigos": [
      "CA05",
      "CA14",
      "CA17",
      "CA21",
      "CA51"
    ]
  },
  {
    "bloque_num": 11,
    "bloque": "Acondicionamiento y cardio",
    "zona_molestia": "Tobillo",
    "opciones_codigos": [
      "CA05",
      "CA10",
      "CA13",
      "CA30",
      "CA44"
    ]
  },
  {
    "bloque_num": 11,
    "bloque": "Acondicionamiento y cardio",
    "zona_molestia": "Muñeca",
    "opciones_codigos": [
      "CA05",
      "CA14",
      "CA17",
      "CA21",
      "CA16"
    ]
  }
] as const;

export const AVISOS_POR_BLOQUE_V12: readonly AvisoBloqueCatalogo[] = [
  {
    "bloque_num": 1,
    "bloque": "Bisagra de cadera",
    "aviso": "Sugerencias iniciales por criterio general (menor carga articular, apoyo, rango controlado). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 2,
    "bloque": "Rodilla dominante",
    "aviso": "Sugerencias iniciales por criterio general (menor carga articular, apoyo, rango controlado). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 3,
    "bloque": "Empuje (horizontal y vertical)",
    "aviso": "Sugerencias iniciales por criterio general (trayectoria guiada, agarre neutro, apoyo y rango controlado). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 4,
    "bloque": "Tracción (vertical y horizontal)",
    "aviso": "Sugerencias iniciales por criterio general (agarre neutro, trayectoria guiada, apoyo en pecho). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 5,
    "bloque": "Core y zona media",
    "aviso": "Sugerencias iniciales por criterio general (columna neutra, menor palanca, apoyo controlado y sin sobrecarga articular). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 6,
    "bloque": "Bíceps, tríceps y hombros",
    "aviso": "Sugerencias iniciales por criterio general (agarre neutro, trayectoria guiada, apoyo corporal y carga controlada). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 7,
    "bloque": "Accesorios de tren inferior",
    "aviso": "Sugerencias iniciales por criterio general (carga isométrica o guiada, menor impacto articular y rango controlado). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 8,
    "bloque": "Potencia, balísticos y pliometría",
    "aviso": "Sugerencias iniciales por criterio general (menor impacto articular, menor pico excéntrico o cambio de plano). En molestias tendinosas o agudas, validar siempre con el profesional tratante antes de reintroducir pliometría o sprints."
  },
  {
    "bloque_num": 9,
    "bloque": "Acarreos y locomoción",
    "aviso": "Sugerencias iniciales por criterio general (menor carga axial, sin demanda de agarre o trabajo concéntrico puro con trineo). Deben validarse según cada caso y la indicación del profesional tratante."
  },
  {
    "bloque_num": 10,
    "bloque": "Movilidad, prehab y flexibilidad",
    "aviso": "Sugerencias iniciales de descarga y movilidad suave sin dolor punzante ni pinzamiento. Ante dolor agudo o irradiado, validar siempre con el profesional tratante."
  },
  {
    "bloque_num": 11,
    "bloque": "Acondicionamiento y cardio",
    "aviso": "Sugerencias iniciales de acondicionamiento con cero o mínimo impacto articular (bicicleta, natación, SkiErg sentado, Air Bike solo brazos). Deben validarse según cada caso y la indicación médica."
  }
] as const;
