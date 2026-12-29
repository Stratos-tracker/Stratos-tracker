/* Airlines the Route Finder searches: home region, name, and what they fly.
 * The first type is the usual one on short sectors, the second on long ones, and
 * the rest are also in the fleet. Last come the main bases, used for fictional flights. Every airline here has routes in the Virtual
 * Radar Server data. Fleets are typical, not a register: check them now and then. */

const TABLE = `
BAW eu A320 B77W A319 A20N A21N A321 A359 A388 B789|British Airways|EGLL EGKK
DLH eu A20N A359 A319 A320 A321 A21N A333 A388 B789|Lufthansa|EDDF EDDM
AFR eu A320 B77W A319 A321 A359 A333 B789|Air France|LFPG LFPO
KLM eu B738 B789 B739 A21N B77W A333|KLM|EHAM
EZY eu A320 A320 A319 A20N A21N|easyJet|EGKK EGCC
EJU eu A320 A320 A319 A20N A21N|easyJet Europe|LFPO LIMC EDDB
RYR eu B738 B738 B38M|Ryanair|EIDW EGSS
IBE eu A320 A359 A319 A321 A20N A21N A333|Iberia|LEMD
AUA eu A320 B763 A321 A20N A21N E190 B789|Austrian|LOWW
TAP eu A320 A333 A319 A321 A20N A21N E190|TAP Air Portugal|LPPT
EIN eu A320 A333 A20N A21N|Aer Lingus|EIDW
AEA eu B738 B789|Air Europa|LEMD
FIN eu A320 A359 A319 A321 E190 A333|Finnair|EFHK
SWR eu A320 B77W A321 A20N A21N A333|Swiss|LSZH
SAS eu A20N A333 A320 A321 A21N A359 CRJ9 E190|SAS|EKCH ENGM ESSA
WZZ eu A21N A21N A320 A321 A20N|Wizz Air|LHBP
AEE eu A20N A21N A320 A321 AT76|Aegean|LGAV
LOT eu B738 B789 E190 E75L B38M|LOT Polish|EPWA
VLG eu A320 A321 A319 A20N A21N|Vueling|LEBL
TOM eu B738 B789 B38M|TUI Airways|EGKK EGCC
TRA eu B738 B738 A21N|Transavia|EHAM
EWG eu A320 A321 A319 A20N A21N|Eurowings|EDDL EDDB
EXS eu B738 B752 A321 A21N|Jet2|EGNM EGCC
BEL eu A320 A333 A319 A20N|Brussels Airlines|EBBR
ITY eu A320 A359 A319 A20N A21N A333|ITA Airways|LIRF LIMC
ICE eu B38M B763 B752|Icelandair|BIKF
BTI eu BCS3 BCS3|airBaltic|EVRA
LGL eu DH8D B738 B38M|Luxair|ELLX
WIF eu DH8D E190|Wideroe|ENBO ENGM
LOG eu AT76 E145|Loganair|EGPF EGPH
KLC eu E190 E75L|KLM Cityhopper|EHAM
THY eu A321 B77W A320 A21N B738 B739 B38M A333 A359 B789|Turkish Airlines|LTFM
PGT eu A20N A21N A320 B738|Pegasus|LTFJ
DAL na A321 A359 A319 A320 A21N B738 B739 B752 B763 A333|Delta|KATL KMSP KJFK KSLC
AAL na A321 B789 A319 A320 A21N B738 B38M B77W|American Airlines|KDFW KCLT KMIA KORD
UAL na B38M B789 A319 A320 A21N B738 B739 B752 B763 B77W|United|KORD KDEN KIAH KEWR KSFO
ACA na A320 B789 A319 A321 B38M A333 B77W|Air Canada|CYYZ CYUL CYVR
SWA na B738 B738 B38M|Southwest|KMDW KHOU KLAS KDEN
JBU na A320 A21N A321|JetBlue|KJFK KBOS
ASA na B739 B739 B738|Alaska Airlines|KSEA KPDX
WJA na B738 B789 B38M|WestJet|CYYC
FFT na A20N A21N A320 A321|Frontier|KDEN
AAY na A320 A320 A319 B38M|Allegiant|KLAS
HAL na B712 A333 A21N|Hawaiian|PHNL
SKW na CRJ9 E75L|SkyWest|KSLC KDEN
RPA na E75L E75L|Republic|KLGA KPHL KDCA
ENY na E75L E75L|Envoy Air|KDFW KORD
EDV na CRJ9 CRJ9|Endeavor Air|KLGA KMSP
JZA na DH8D CRJ9 E75L|Jazz|CYYZ CYVR CYHZ
POE na DH8D E295|Porter|CYTZ CYYZ CYOW
FDX na B752 B763|FedEx|KMEM KIND
UPS na B752 B763|UPS|KSDF
GTI na B763 B744|Atlas Air|KCVG KMIA
CKS na B763 B744|Kalitta Air|KCVG KMIA
ABW eu B744 B748|AirBridgeCargo|UUEE
CLX eu B744 B748|Cargolux|ELLX
GEC eu B77L B77L|Lufthansa Cargo|EDDF
BOX eu B77L B77L|AeroLogic|EDDP EDDF
BCS eu B752 B763|European Air Transport|EDDP
DHK eu B752 B763|DHL Air UK|EGNX
CAO as B77L B744|Air China Cargo|ZBAA ZSPD
AMX la B738 B789 B38M|Aeromexico|MMMX
VOI la A20N A21N A320 A321|Volaris|MMGL MMTJ
AVA la A320 B789 A319 A20N|Avianca|SKBO
CMP la B738 B39M|Copa|MPTO
LAN la A320 B789 A319 A321 A20N B763|LATAM|SCEL SPJC
TAM la A320 B77W A319 A321 A20N A21N A359 B789|LATAM Brasil|SBGR
GLO la B738 B38M|GOL|SBGR SBGL
AZU la A20N A333 A21N AT76 E295|Azul|SBKP
ARG la B738 A333 B38M E190|Aerolineas Argentinas|SAEZ SABE
UAE me B77W A388 A359|Emirates|OMDB
QTR me B738 B77W A320 A333 A359 A388 B789|Qatar Airways|OTHH
ETD me A320 B789 A321 A21N A359 A388 B77W|Etihad|OMAA
SVA me A320 B77W A321 A20N A333 B789|Saudia|OEJN OERK
MEA me A321 A332 A320 A21N|MEA|OLBA
FDB me B738 B38M|flydubai|OMDB
GFA me A20N B789 A320 A21N|Gulf Air|OBBI
OMA me B738 B789 B38M A333|Oman Air|OOMS
KAC me A20N B77W A320 A333|Kuwait Airways|OKKK
RJA me A320 B788 A319 A321 E190|Royal Jordanian|OJAI
ELY me B738 B789 B739|El Al|LLBG
ETH af B738 A359 B38M B789 B77W DH8D|Ethiopian|HAAB
MSR af B738 B789 A20N A21N A333 B77W|EgyptAir|HECA
RAM af B738 B789 B38M E190 AT76|Royal Air Maroc|GMMN
KQA af B738 B788 E190|Kenya Airways|HKJK
SAA af A320 A333|South African Airways|FAOR
DAH af B738 A332 AT76|Air Algerie|DAAG
SIA as B38M A359 B738 A388 B77W|Singapore Airlines|WSSS
CPA as A333 A359 A320 A321 A21N B77W|Cathay Pacific|VHHH
JAL as B738 B789 B763 A359 B77W|Japan Airlines|RJTT RJAA
ANA as A321 B77W A320 A21N B738 B763 B789 A388|ANA|RJTT RJAA
KAL as B739 B77W B738 B38M A21N A333 A388 B789|Korean Air|RKSI RKSS
CCA as A321 B77W A319 A320 A20N B738 A333 A359 B789|Air China|ZBAA
CES as A320 B77W A319 A321 A20N B738 A333 A359 B789|China Eastern|ZSPD
CSN as A321 B77W A319 A320 A20N A21N B738 A333 A359 B789|China Southern|ZGGG
THA as A320 A359 B77W B789|Thai Airways|VTBS
MAS as B738 A359 B38M A333|Malaysia Airlines|WMKK
GIA as B738 B77W A333|Garuda Indonesia|WIII
EVA as A321 B77W A333 B789|EVA Air|RCTP
AIC as A20N B77W A320 A321 A21N A359 B789|Air India|VIDP VABB
IGO as A20N A21N A320 AT76|IndiGo|VIDP VOBL
HVN as A321 A359 A21N B789|Vietnam Airlines|VVNB VVTS
VJC as A321 A333 A320 A21N|VietJet|VVTS VVNB
AXM as A320 A320 A20N A21N|AirAsia|WMKK
PAL as A321 B77W A320 A21N A333 A359|Philippine Airlines|RPLL
KZR as A320 B763 A321 A20N A21N|Air Astana|UAAA
SBI as A320 A21N A20N B738|S7 Airlines|UNNT
AFL as A320 B77W A321 B738 A333 A359|Aeroflot|UUEE
SVR as A320 A321 A319|Ural Airlines|USSS
QFA oc B738 B789 A333 A388 A21N|Qantas|YSSY YMML YBBN
JST oc A320 B788 A321 A21N|Jetstar|YMML YSSY
VOZ oc B738 B738 B38M|Virgin Australia|YBBN YMML
ANZ oc A320 B789 A20N A21N AT76 B77W|Air New Zealand|NZAA NZCH
QLK oc DH8D E190|QantasLink|YSSY YBBN
FJI oc B738 A333 A359 B38M|Fiji Airways|NFFN`;

/** ICAO code -> { icao, name, region, types: [short sectors, long sectors, others...], bases } */
export const CARRIERS = new Map(TABLE.trim().split('\n').map(line => {
  const [left, name, bases] = line.split('|'), [icao, region, ...types] = left.split(' ');
  return [icao, { icao, name, region, types, bases: bases.split(' ') }];
}));

export const REGIONS = [
  { id: 'eu', label: 'Europe' }, { id: 'na', label: 'North America' }, { id: 'la', label: 'Latin America, Caribbean' }, { id: 'me', label: 'Middle East' },
  { id: 'af', label: 'Africa' }, { id: 'as', label: 'Asia' }, { id: 'oc', label: 'Oceania' },
];

/** The region of an airport, from its ICAO code. */
export function regionOf(icao) {
  const code = String(icao || '').toUpperCase();
  if (/^(LL|O[^AP])/.test(code)) return 'me';
  if (/^(E|L|B[IK]|GC|U[KLMRUW])/.test(code)) return 'eu';
  if (/^(K|C|PA|BG)/.test(code)) return 'na';
  if (/^[MTS]/.test(code)) return 'la';
  if (/^[DFGH]/.test(code)) return 'af';
  if (/^[RVWZUO]/.test(code)) return 'as';
  return /^[AYNP]/.test(code) ? 'oc' : '';
}

const words = text => text.split(' ');
/** Kinds of flight: the airlines that fly them, or the airports one end must be. */
export const KINDS = [
  { id: 'lowcost', label: 'Low-cost airlines', airlines: words('EZY EJU RYR WZZ VLG EWG TRA PGT EXS JBU SWA FFT AAY POE VOI GLO AZU IGO AXM VJC JST FDB') },
  { id: 'regional', label: 'Regional and turboprop', airlines: words('WIF LOG KLC LGL BTI SKW RPA ENY EDV JZA QLK') },
  { id: 'cargo', label: 'Cargo', airlines: words('FDX UPS GTI CKS CLX GEC BOX BCS DHK ABW CAO') },
  { id: 'island', label: 'Island airports', airports: words('LPMA GCTS GCLP GCRR GCFV LEPA LEIB LEMH LGIR LGRP LGSR LGMK LGKO LGKR LGZA LGSK LICJ LIEO LIEE LFKJ LFKB LMML LCLK LPPD LPLA PHNL PHOG PHKO PHLI TJSJ TNCM TNCA TNCC TBPB MKJS MYNN MWCR TFFR TFFF TLPL TAPA FMEE FIMP FSIA VRMM WADD NFFN NTAA NWWW ROAH BIKF EKVG EGPB EGPA ENSB TXKF VTSP VTSM WMKL RPVM RPVK KEYW') },
  { id: 'tricky', label: 'Challenging airports', airports: words('LOWI LPMA VNKT MHTG EGLC LSZA LSGS KASE KEGE KJAC KSAN KDCA PAJN NZQN TNCM LXGB SKBO SLLP SEQM SPZO SBRJ LFKC LFLB LFMN LGSK LGSR LGKR LIRQ ENSB ENTC BIIS CYLW ZULS VILH') },
];
