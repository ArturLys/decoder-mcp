// Ciphers to click on: famous ones, and a few everyday ones.
export interface Example {
  name: string
  when: string
  about: string
  input: string
  /** place on the time control */
  stop: number
  /** a word to drag through it */
  word?: string
}

export const EXAMPLES: Example[] = [
  {
    "name": "Kryptos",
    "when": "1990",
    "about": "The sculpture outside the CIA, part one",
    "input": "EMUFPHZLRFAXYUSDJKZLDKRNSHGNFIVJYQTQUXQBQVYUVLLTREVJYQTMKYRDMFD",
    "stop": 2
  },
  {
    "name": "Zodiac",
    "when": "1969",
    "about": "The killer’s first cipher: several symbols for every letter",
    "input": "9%P/Z/UB%kOR=pX=B\nWV+eGYF69HP@K!qYe\nMJY^UIk7qTtNQYD5)\nS(/9#BPORAU%fRlqE\nk^LMZJdr`pFHVWe8Y\n@+qGD9KI)6qX85zS(\nRNtIYElO8qGBTQS#B\nLd/P#B@XqEHMU^RRk\ncZKqpI)Wq!85LMr9#\nBPDR+j=6`N(eEUHkF\nZcpOVWI5+tL)l^R6H\nI9DR_TYr`de/@XJQA\nP5M8RUt%L)NVEKH=G\nrI!Jk598LMlNA)Z(P\nzUpkA9#BVW`+VTtOP\n^=SrlfUe67DzG%%IM\nNk)ScE/9%%ZfAP#BV\npeXqWq_F#8c+@9A9B\n%OT5RUc+_dYq_^SqW\nVZeGYKE_TYA9%#Lt_\nH!FBX9zXADd`7L!=q\n_ed##6e5PORXQF%Gc\nZ@JTtq_8JI+rBPQW6\nVEXr9WI6qEHM)=UIk",
    "stop": 2
  },
  {
    "name": "Feynman",
    "when": "1940s",
    "about": "A colleague at Los Alamos gave him this one, and he never solved it",
    "input": "MEOTAIHSIBRTEWDGLGKNLANEAINOEEPEYSTNPE\nUOOEHRONLTIROSDHEOTNPHGAAETOHSZOTTENTK\nEPADLYPHEODOWCFORRRNLCUEEEEOPGMRLHNNDF\nTOENEALKEHHEATTHNMESCNSHIRAETDAHLHEMTE\nTRFSWEDOEOENEGFHETAEDGHRLNNGOAAEOCMTUR\nRSLTDIDOREHNHEHNAYVTIERHEENECTRNVIOUOE\nHOTRNWSAYIFSNSHOEMRTRREUAUUHOHOOHCDCHT\nEEISEVRLSKLIHIIAPCHRHSIHPSNWTOIISISHHN\nWEMTIEYAFELNRENLEERYIPHBEROTEVPHNTYATI\nERTIHEEAWTWVHTASETHHSDNGEIEAYNHHHNNHTW",
    "stop": 2
  },
  {
    "name": "Smithy Code",
    "when": "2006",
    "about": "Hidden in a judge’s Da Vinci Code ruling: one guessed word opens it",
    "input": "JAEIEXTOSTGPSACGREAMQWFKADPMQZV",
    "stop": 1,
    "word": "who are you"
  },
  {
    "name": "Layers",
    "when": "",
    "about": "Base64 around ROT13",
    "input": "R3VyIHBueHIgdmYgbiB5dnIsIG9oZyBndXIgcGJieHZyZiBuZXIgZXJueS4=",
    "stop": 0
  },
  {
    "name": "Emoji",
    "when": "",
    "about": "A symbol for every letter",
    "input": "🍓🍌 🍒🍍🥝🥕🍕🍞🍩🧀☕ 🥑🍍🍍🍑🍋 🍇 🍋🍓🍇🍉🍉 🥥🍍🍉🍍🍋🌽🍩🍑🍍 🍩🍒 🥥🍕🍍 ☕🍩🍩🍔 🍇🍒🍟 🍋🍕🍩🌮🍋 🥥🍕🍍 🍓🍩🍩🍒 🥥🍩 🍍🍣🍍☕🍌🍩🍒🍍 🌮🍕🍩 🍇🍋🥑🍋",
    "stop": 1
  }
]
