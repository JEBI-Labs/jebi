[site]: https://jebi.app
[site-explore]: https://jebi.app/explore
[site-guide]: https://jebi.app/guide
[site-network]: https://jebi.app/guide#network
[site-compose]: https://jebi.app/compose
[site-points]: https://jebi.app/points
[site-registry]: https://jebi.app/registry
[site-performance]: https://jebi.app/registry/performance
[site-api]: https://jebi.app/guide/api
[site-zip]: https://jebi.app/jebi-extension.zip
[store]: https://chromewebstore.google.com/detail/hdkekfiimllmafcpnabckbdbcelcmpie
[card-mint]: https://jebi.app/b/cqkd3ecv
[card-tip]: https://jebi.app/b/qpanskaf
[card-ready]: https://jebi.app/b/9zxn0emz
[card-quadrix]: https://jebi.app/b/ec1g3k2w
[card-sdog]: https://jebi.app/b/xdzeth9r
[card-giwater]: https://jebi.app/b/xkwsp2mc
[card-bridge]: https://jebi.app/b/3x6rvjjb

# JEBI

[English](./README.md) · **한국어**

**JEBI는 모든 GIWA 트랜잭션을 공유 링크로 바꾸고, 그 링크는 피드에서 바로 실행되는 카드로 열립니다.**

- **솔루션.** GIWA 컨트랙트 호출 하나를 링크 하나에 담습니다. 링크는 JEBI 사이트에서, 또는 크롬 확장
  프로그램을 설치하면 X 타임라인 안에서 카드로 열리고, 그 자리에서 실행됩니다. 카드에는 생성자의 DOJANG
  인증 상태가 표시되며, 렌더링할 때마다 온체인에서 읽습니다.
- **타깃.** 팔로워를 GIWA 온체인 행동으로 연결하려는 크리에이터, 그리고 자기 컨트랙트에 사용자를 데려와야
  하는 GIWA 프로젝트.
- **핵심 가치.** 검증된 컨트랙트가 블록이 됩니다. 누구나 블록을 조합해 카드를 만들고 공유하며, 카드가
  실행되면 보상을 받습니다. 라우터를 거치는 호출에는 실행자가 입력한 금액에 포함된 1% 커미션이 있고,
  그 70%가 생성자 몫입니다. MOI 포인트도 쌓입니다.

GIWA Sepolia 테스트넷(체인 91342) 전용입니다. 모든 트랜잭션은 실제 온체인 트랜잭션이고, 무료 테스트 ETH로 냅니다.

[![JEBI 사이트: 모든 GIWA 트랜잭션을 공유 카드 한 장으로](docs/assets/readme/01-home.jpg)][site]

**라이브 사이트: <https://jebi.app>** · [크롬에서 HEUNGBU 설치][store] · 사이트 안 문서: [/guide][site-guide] · API 레퍼런스: [/guide/api][site-api] · 블록 대시보드: [/registry/performance][site-performance] · 저장소의 기술 문서: [docs/](./docs) (영문)

---

## 목차

- [순서대로 따라 하기](#순서대로-따라-하기) (1–5단계는 10분 정도)
- [JEBI가 다른 점](#jebi가-다른-점)
- [작동 방식](#작동-방식)
- [GIWA Sepolia 컨트랙트](#giwa-sepolia-컨트랙트)
- [저장소 구조](#저장소-구조) · [기술 스택](#기술-스택)
- [로컬에서 실행](#로컬에서-실행)
- [보안](#보안) · [로드맵](#로드맵) · [팀](#팀) · [라이선스](#라이선스)

용어: **블록(block)** 은 레지스트리에 등록된 검증된 컨트랙트 함수 하나입니다. 블록 하나로 된 카드가
**콜(call)**, 블록을 최대 5개까지 순서대로 묶은 카드가 **체인 콜(chain call)** 입니다. **카드(card)** 는
링크가 열렸을 때의 모습입니다.

---

## 순서대로 따라 하기

| # | 단계 | 필요한 것 | 시간 |
| --- | --- | --- | --- |
| 1 | [카드 둘러보기](#1-사이트를-열고-카드-둘러보기) | 없음 | 1분 |
| 2 | [GIWA Sepolia 지갑 준비](#2-giwa-sepolia-지갑-준비) | 크롬 + MetaMask 또는 OKX Wallet | 3–5분 |
| 3 | [단일 콜 실행: 무료 민트](#3-단일-콜-실행-무료-민트) | 가스용 소량의 테스트 ETH | 1분 |
| 4 | [체인 콜 실행: 카드 한 장에 세 단계](#4-체인-콜-실행-카드-한-장에-세-단계) | 수수료 0.001 ETH + 가스 | 2–3분 |
| 5 | [금액 카드 실행과 1% 커미션 확인](#5-금액-카드-실행과-1-커미션-확인) | 원하는 소액 | 1분 |
| 6 | [내 카드 만들어 게시하기](#6-내-카드-만들어-게시하기) | 추가 비용 없음 (가스 없음) | 2–3분 |
| 7 | [크리에이터 수익, 포인트, 블록 대시보드 확인](#7-크리에이터-수익-포인트-블록-대시보드-확인) | 추가 비용 없음 | 1–2분 |
| 8 | [(선택) Ethereum Sepolia에서 오는 브리지 카드](#8-선택-ethereum-sepolia에서-오는-브리지-카드) | Ethereum Sepolia의 Sepolia ETH | 5분 |
| 9 | [크롬 확장 프로그램 설치, X에서 카드 보기](#9-크롬-확장-프로그램-설치와-x에서-카드-보기) | 크롬, X 계정 | 5분 |

### 1. 사이트를 열고 카드 둘러보기

**할 일:** **[jebi.app/explore][site-explore]** 를 엽니다. 지갑도 설치도 필요 없습니다.

**보이는 것:** 게시된 카드 목록. 카드마다 사진, 제목, 생성자 주소와 **Dojang verified** 인장(생성자가
미인증이면 경고), 블록 수가 보입니다.

**카드 링크를 바로 열면** (`jebi.app/b/…`, X에서 공유되는 링크) 사이트 메뉴 없이 **카드만** 보입니다. 그 아래에
신뢰 정보 한 줄(생성자의 DOJANG 인장, 모든 블록이 레지스트리에 있는지, 실행 횟수), **Details** 펼침(생성자,
단계별 프로젝트와 체인, 커미션, 날짜, 링크), **Copy link** / **Share on X**, **More cards on JEBI** 가 있습니다.

**지갑이 없는 휴대폰** (예: X 앱 안의 브라우저)에서는 카드 버튼이 **Open in a wallet app** 으로 바뀝니다.
**Open in MetaMask**, **Open in OKX Wallet** 을 누르면 같은 카드가 지갑 앱의 내장 브라우저에서 열리고(앱이
없으면 다운로드 페이지), 다른 지갑은 **Copy link** 로 붙여 넣습니다. 이 연결은 코드와 테스트로 만들어 두었고,
실제 휴대폰에서의 끝까지 확인은 아직입니다.

쇼케이스 카드 7장:

| 카드 | 종류 | 하는 일 |
| --- | --- | --- |
| [Mint a JEBI GOURD][card-mint] | 콜 | 샘플 NFT 한 개를 무료로 민트 |
| [Tip the creator][card-tip] | 콜, 금액 입력 | 입력한 ETH를 카드 생성자에게 전송, 1% 커미션은 입력 금액에 포함 |
| [Get GIWA-ready][card-ready] | 체인 콜, 블록 3개 | DOJANG 인증(테스트넷 수수료 0.001 ETH) → 업비트 Web3(UP) 이름 → TEST 토큰 10개 |
| [Try a crypto index with Quadrix][card-quadrix] | 체인 콜, 블록 3개 | 무료 테스트 바스켓 → qDUO 인덱스 참여 → 일부 지분 환매 |
| [Buy SDOG on SAE][card-sdog] | 체인 콜, 블록 2개 | SAE에서 무료 테스트 ETH(tETH) 받기 → SAE 런치패드에서 SDOG 구매 |
| [Earn with Giwater][card-giwater] | 콜, 토큰 금액 | 테스트 USDC를 Giwater Earn 볼트에 예치 |
| [Bridge to GIWA and buy DexGate][card-bridge] | 체인 콜, 블록 3개, 체인 2개 | Ethereum Sepolia에서 ETH 브리지 → WETH 래핑 → Ammora에서 DXGT 구매 |

파트너 블록은 GIWA 프로젝트들(GIWA, Ammora, SAE, Giwater Finance, Quadrix Finance)의 공개 테스트넷
컨트랙트를 호출하며, JEBI가 검토해 등록한 것입니다. 이 프로젝트들과의 파트너십을 뜻하지 않습니다.

![카드 페이지: 카드만, 그 아래 신뢰 정보 한 줄, Details, Copy link, Share on X](docs/assets/readme/03-card-mint.jpg)

### 2. GIWA Sepolia 지갑 준비

**할 일:**

1. 크롬에 **[MetaMask](https://metamask.io/download)** 또는 **[OKX Wallet](https://www.okx.com/web3)** 을
   설치합니다. 페이지에 자신을 알리는 지갑(EIP-6963)이면 모두 동작합니다. 가치 있는 자산이 없는 새 계정을 쓰세요.
2. **[jebi.app/guide#network][site-network]** 에서 **Add GIWA Sepolia to wallet** 을 누릅니다. 지갑을
   연결하고(지갑이 여러 개면 고름) 네트워크를 추가한 뒤 전환합니다. 직접 추가하려면:

   | 항목 | 값 |
   | --- | --- |
   | 네트워크 이름 | GIWA Sepolia |
   | RPC URL | `https://sepolia-rpc.giwa.io` |
   | 체인 ID | `91342` (`0x164ce`) |
   | 통화 | ETH |
   | 블록 익스플로러 | `https://sepolia-explorer.giwa.io` |

3. 테스트 ETH 받기: [GIWA 파우셋](https://faucet.giwa.io/) 또는
   [Lambda256 파우셋](https://faucet.lambda256.io/giwa-sepolia)에 지갑 주소를 넣습니다 (GIWA 파우셋 전체
   목록: <https://docs.giwa.io/get-started/faucets.md>).

**얼마면 충분한가:** **0.005 ETH** 면 3–7단계를 넉넉히 합니다. GIWA Sepolia의 가스비는 그중 극히 일부입니다
(작성 시점 가스 가격 약 0.001 gwei). 고정 비용은 4단계의 DOJANG 수수료 0.001 ETH와, 5단계에서 직접 정하는
팁 금액뿐입니다.

**보이는 것:** 지갑이 *GIWA Sepolia* 에 있고 테스트 ETH 잔액이 있습니다.

![문서 페이지: 클릭 한 번으로 네트워크 추가, 이어서 테스트 ETH 받기](docs/assets/readme/07-guide-network.jpg)

### 3. 단일 콜 실행: 무료 민트

**할 일:** **[Mint a JEBI GOURD][card-mint]** 를 열고 **Connect wallet** → **Mint NFT** 를 누른 뒤 지갑에서
승인합니다. 다른 네트워크에 있으면 카드가 먼저 전환을 요청합니다.

**보이는 것:** 카드가 *확인 중* 으로 바뀌었다가 성공 표시, 익스플로러 트랜잭션 링크, **+10 MOI** 가
나옵니다. 지갑에 NFT(JEBI Gourd)가 들어옵니다.

**가스.** 민트 자체는 무료이고, 가스(아주 적은 테스트 ETH)는 보통 본인이 냅니다. JEBI가 가스를 대신
내는 경우(버튼에 "Gas free · sponsored", 트랜잭션 대신 메시지에 서명하면 JEBI 릴레이어가 전송)는 다음
조건을 **모두** 만족할 때뿐입니다.

- 그 단계의 블록이 대납 가능(sponsorable)으로 표시됨 (현재는 GOURD 민트만);
- 지갑이 GIWA에서 **DOJANG 인증**됨 (새 지갑은 미인증이며, 4단계에서 인증됩니다);
- 일반 지갑 주소일 것 (EOA, 또는 Simple7702Account에 위임한 EIP-7702 계정);
- 하루 한도 안일 것: 지갑당 24시간 한도(라이브 사이트는 2026-11-30 녹화일에 맞춰 10회로 올림, 코드 기본값
  3회), 전체 일일 한도(라이브 100회), 30초 쿨다운;
- 릴레이어에 가스 잔액이 충분할 것.

하나라도 맞지 않으면 카드는 그냥 일반 방식으로 실행되고 가스는 본인이 냅니다.

### 4. 체인 콜 실행: 카드 한 장에 세 단계

**할 일:** **[Get GIWA-ready][card-ready]** 를 열고 연결한 뒤 실행합니다.

| 단계 | 블록 | 하는 일 | 비용 |
| --- | --- | --- | --- |
| 1 | Get DOJANG verified (GIWA) | GIWA 파우셋 확장 컨트랙트의 `payAndIssueEAS()` 호출: 지갑에 30일짜리 테스트넷 DOJANG 인증 | 수수료 0.001 ETH + 가스 |
| 2 | Register your UP name (GIWA) | 입력한 업비트 Web3 이름 등록 (3–32자: a–z, 0–9, -). 1단계 필요 | 가스 |
| 3 | Claim TEST tokens (GIWA) | GIWA 파우셋에서 TEST 토큰 10개 받기, 하루 한 번. 1단계 필요 | 가스 |

**보이는 것:** 단계가 컨펌될 때마다 같은 카드에 성공, **+10 MOI**, 다음 단계로 가는 **Continue** 버튼이
나옵니다. 카드의 진행 막대가 단계마다 한 칸씩 찹니다.

**한 번에 승인?** 지갑이 GIWA Sepolia에 대해 원자적 배치(EIP-5792 `wallet_getCapabilities`)를 지원한다고
알릴 때만입니다. 그러면 카드가 입력을 미리 다 받고 버튼이 **Run all 3 steps** 로 바뀌며, 같은 체인의
단계들이 한 번의 승인으로 실행됩니다. 그렇지 않으면(현재 대부분) 단계마다 승인합니다. 브리지처럼 다른
체인의 단계는 항상 따로 실행됩니다.

이제 지갑이 DOJANG 인증되었으므로, 이후 GOURD 민트는 대납될 수 있습니다(3단계).
수수료 없는 다른 체인 콜: [Try a crypto index with Quadrix][card-quadrix] (토큰 승인이 포함되며, 필요한
단계 앞에서 카드가 승인을 요청합니다).

![체인 콜: 블록 셋, 카드 한 장](docs/assets/readme/04-card-chain.jpg)

### 5. 금액 카드 실행과 1% 커미션 확인

**할 일:** **[Tip the creator][card-tip]** 를 열고 금액(예: `0.001`)을 입력해 실행합니다.

**보이는 것:** 입력한 금액이 실제로 쓰는 총액이고, 1% 커미션은 그 안에 포함됩니다. 승인 전에 카드가
나눈 내역을 밝힙니다: *Includes a 1% JEBI commission: 0.000009900990099009 ETH of the 0.001 ETH you send
(0.000990099009900991 ETH reaches the app).* 지갑은 0.001 ETH를 요청합니다. 서버가 라우팅 금액(수수료를
더해도 입력값을 넘지 않는 가장 큰 금액, 라우터와 같은 반올림)을 계산합니다. 트랜잭션은 **JebiRouter** 를
거치며, 라우터가 그 금액을 받는 사람에게 그대로 전달하고 그 금액에 대한 1% 수수료를 받습니다. **수수료의
70%가 카드 생성자에게**, 30%가 JEBI 트레저리에 적립되며, 둘 다 라우터에서 인출할 수 있는 잔액입니다.

토큰 카드도 같은 방식으로 그 토큰에서 동작합니다. [Buy SDOG on SAE][card-sdog] (tETH)와
[Earn with Giwater][card-giwater] (USDC)도 입력한 금액이 총액이며, 라우터에는 그 금액 이하만 승인하고,
수수료는 파트너 컨트랙트가 실제로 쓴 금액에만 붙습니다. 지갑이 직접 호출해야 하는 블록(브리지, 래핑, DOJANG, 이름, 파우셋, Quadrix)은 직접
호출되며 커미션이 없습니다.

![금액 카드: 서명 전에 커미션이 표시됨](docs/assets/readme/05-card-tip.jpg)

### 6. 내 카드 만들어 게시하기

**할 일:** **[jebi.app/compose][site-compose]** 를 엽니다.

1. **블록 고르기:** 레시피(Tip jar, Free mint, Bridge, wrap, buy)로 시작하거나 18개 블록 목록에서 추가합니다
   (프로젝트·종류별 필터). 블록 하나면 콜, 최대 **5개** 를 이으면 체인 콜입니다.
2. **세부 정보와 게시:** 나만 아는 값(예: 팁 받을 주소), 제목과 설명을 채우고, 사진을 고릅니다: 준비된
   사진(preset) 또는 직접 업로드.
3. 지갑을 연결하고 **Publish card** 를 누릅니다. **메시지에 서명할 뿐, 트랜잭션도 가스도 없습니다.** 서명이
   생성자임을 증명합니다.

**보이는 것:** 짧은 링크(`/b/xxxxxxxx`)가 붙은 내 카드, **Copy link** 와 **Share on X**. 링크를 여는 사람은
누구나 같은 카드를 봅니다. 커미션과 포인트는 게시한 지갑으로 갑니다.

![카드 만들기: 블록 고르기, 이어서 세부 정보와 게시](docs/assets/readme/06-compose.jpg)

### 7. 크리에이터 수익, 포인트, 블록 대시보드 확인

**크리에이터 수익** — 누군가 내 카드를 실행한 뒤(또는 6단계의 팁 카드를 직접 실행한 뒤) 카드를 게시한 지갑으로
**[jebi.app/points][site-points]** 를 엽니다. **Creator earnings** 패널에:

- **Ready to withdraw**: 자산별(ETH와 라우팅 토큰) 지금 인출할 수 있는 커미션. JebiRouter 에서 실시간으로
  읽고, 자산마다 **Withdraw** 버튼(트랜잭션 한 번, 내 지갑으로).
- **Earned so far**: 누적 수익(1% 커미션의 70%)과 카드별 수익·실행 수.

`jebi.app/points?account=0x…` 는 아무 지갑의 포인트와 수익을 읽기 전용으로 보여 줍니다. 예: 쇼케이스 생성자
[`/points?account=0x0a13…5A75`](https://jebi.app/points?account=0x0a1301df431cC9B855620149B865a3aC62d35A75).

**MOI 포인트** — 같은 페이지에 내 합계, 최근 내역, 리더보드가 보입니다. 포인트는 트랜잭션이 온체인에서
확인된 뒤에만 적립됩니다.

| 이벤트 | 포인트 |
| --- | --- |
| 카드 실행 (컨펌된 트랜잭션마다) | +10 MOI |
| 다른 사람이 내 카드를 실행 | 나에게 +5 MOI |
| 내 카드가 다른 사람에게 처음 실행됨 | 나에게 +20 MOI, 카드당 한 번 |

일일 한도가 있습니다(지갑별, 카드별, 생성자별). 내 카드를 내가 실행하면 실행자 포인트만 받고 생성자
포인트는 없습니다.

같은 잔액은 누구나 온체인에서 확인할 수 있습니다: JebiRouter 의 ETH `claimable(account)` / `withdraw()`,
토큰 `claimableToken(token, account)` / `withdrawToken(token)`
([익스플로러](https://sepolia-explorer.giwa.io/address/0x7E05B723abf92141474b7cF6d54c4447828c6f65)).

![/points 의 크리에이터 수익: 인출 가능액, 누적 수익, 카드별](docs/assets/readme/08-points.jpg)

**블록 대시보드** — **[jebi.app/registry/performance][site-performance]** 를 엽니다. 등록된 블록마다 실행 수,
지갑 수, 라우팅된 금액과 커미션, 블록별 14일 추이가 있고, 블록마다 상세 페이지(`/registry/{블록 id}`)에서 최근
실행과 그 블록을 쓰는 카드를 볼 수 있습니다. 라우팅되는 블록은 JebiRouter 이벤트로, 직접 호출되는 블록은
포인트용으로 검증된 실행으로 셉니다. 같은 수치를 API 로도 제공합니다(`GET /api/stats`, `/api/stats/blocks`,
`/api/stats/blocks/{id}`, `/api/stats/creators/{account}`, [/guide/api][site-api]). **지금 보이는 수치는 사용자가
아니라 팀의 테스트 지갑에서 나온 것입니다.**

![블록 성과: 합계와 JebiRouter 를 거친 금액](docs/assets/readme/10-dashboard.jpg)

### 8. (선택) Ethereum Sepolia에서 오는 브리지 카드

**필요한 것:** **Ethereum Sepolia** 의 Sepolia ETH (예:
[Google Cloud Sepolia 파우셋](https://cloud.google.com/application/web3/faucet/ethereum/sepolia)).

**할 일:** **[Bridge to GIWA and buy DexGate][card-bridge]** 를 엽니다.

1. **Bridge ETH to GIWA** 는 Ethereum Sepolia에서 실행됩니다. 카드가 지갑에 체인 전환을 요청한 뒤 GIWA 공식
   브리지(OptimismPortal `depositTransaction`)를 호출합니다. ETH는 1–3분 뒤 GIWA Sepolia에 도착합니다.
2. **Wrap ETH**: GIWA에서 WETH로 래핑합니다 (카드가 GIWA Sepolia로 다시 전환).
3. **Buy DexGate (DXGT)**: 그 WETH로 Ammora 본딩 커브에서 구매하며, JebiRouter를 거칩니다(1% 커미션). 카드
   생성자는 Ammora 리퍼러로도 전달됩니다.

   DexGate는 2026-12-01에 런치 커브 목표에 도달해, 이 단계는 이제 지갑을 여는 대신 "This token has left its
   launch curve…" 안내를 보여 줍니다. Ammora 구매를 해 보려면 **Buy an Ammora launch token** 블록으로 카드를
   만들고 아직 거래 중인 커브를 고르세요(선택 목록에 나옵니다).

![브리지 카드: 체인 둘, 단계 셋](docs/assets/readme/09-card-bridge.jpg)

### 9. 크롬 확장 프로그램 설치와 X에서 카드 보기

**할 일:**

1. **[크롬 웹스토어의 JEBI — HEUNGBU][store]** 에서 **Chrome에 추가** 를 누릅니다. 새 버전이 스토어에
   게시되면 크롬이 자동으로 업데이트합니다.
2. **1.1.0의 Ammora 토큰 선택 카드**를 바로 사용하려면 **[jebi-extension.zip][site-zip]** 을 내려받아
   압축을 풉니다. `chrome://extensions` 에서 **개발자 모드**를 켜고 **압축해제된 확장 프로그램을 로드합니다**
   (Load unpacked)를 눌러 `manifest.json` 이 들어 있는 `chrome-mv3` 폴더를 고릅니다. 테스트할 때는 HEUNGBU
   한 개만 활성화하세요. ZIP으로 설치한 버전은 압축을 푼 파일을 교체한 후 확장 프로그램의 **새로고침**을
   눌러 업데이트합니다.
3. [x.com](https://x.com) 을 엽니다 (이미 열려 있던 X 탭은 새로고침).
4. JEBI 카드 링크가 들어 있는 게시물을 찾습니다. 가장 빠른 방법은 내 게시물입니다: 6단계에서 **Share on X**
   를 누르거나(위 카드 링크 아무거나 올려도 됨) 그 게시물을 엽니다.

**보이는 것:**

- 게시물의 링크가 **카드** 로 바뀌고, 타임라인 안에서 바로 실행됩니다: 연결, 승인, 성공, 포인트.
- 모든 게시물의 액션 바 끝에 **JEBI 마크** 가 붙습니다. 누르면 게시물별 메뉴가 열립니다:
  - **Send MOI to @author**: 작성자에게 GIWA Sepolia ETH를 보냅니다. 작성자의 핸들이 등록된 `.jebi` 이름과
    연결되면 받는 주소가 자동으로 채워지고, 아니면 주소를 붙여 넣습니다. (일반 전송, 커미션 없음)
  - **Reply with a card**: 게시된 카드를 검색해 이 게시물에 카드로 답글을 답니다.
  - **Compose a card**: 카드 만들기. 맨 위에 원탭 *Tip jar for @author* 가 있습니다.
  - **Mint this post as an NFT**: 게시물을 JebiPost 컨트랙트에 NFT로 민트합니다 (게시물당 한 번).
- 오른쪽 아래, X 자체 버튼 옆의 둥근 **JEBI** 버튼은 **Cards**, **Compose**, **Send**, **Me** 탭이 있는 패널을 엽니다.

**문제 해결**

| 증상 | 해결 |
| --- | --- |
| 링크가 일반 링크로 남음 | 확장 프로그램을 설치·업데이트한 뒤 X 탭을 새로고침합니다. zip은 `jebi.app`, `www.jebi.app`, `api.jebi.app`, `jebi-app.onrender.com` 링크를 인식하고 다른 호스트는 건드리지 않습니다. `chrome://extensions` 에서 켜져 있는지 확인합니다. |
| "Wrong network" / 지갑이 다른 체인 | 카드의 전환 버튼을 누르거나 2단계처럼 GIWA Sepolia를 추가합니다. |
| "No wallet found" | MetaMask나 OKX Wallet을 설치하고, 켜져 있으며 x.com에서 허용되어 있는지 확인한 뒤 탭을 새로고침합니다. 지갑이 여러 개면 카드가 고르라고 묻습니다 (나중에 패널의 **Me** 탭에서 변경). |
| "Wallet bridge failed to load" | X가 열린 상태에서 확장 프로그램이 다시 로드된 경우입니다. X 탭을 새로고침합니다. |
| ETH 부족 | 카드에 파우셋 링크가 나옵니다. 2단계 참고. |
| JEBI 메뉴의 받는 주소가 비어 있음 | 작성자에게 `.jebi` 이름이 없습니다. 주소를 붙여 넣습니다. |

---

## JEBI가 다른 점

- **조합은 열고, 부품만 검증합니다.** JEBI는 누가 링크를 만들지가 아니라 어떤 컨트랙트가 블록이 될지를
  정합니다. 현재 블록 18개(오프체인 레지스트리
  [`packages/core/src/blocks.seed.ts`](packages/core/src/blocks.seed.ts), 온체인 **JebiRegistry** 에 블록마다
  스펙 해시와 함께 기록)를 누구나 `/compose` 에서 조합합니다. 온체인에서 **JebiRouter** 는 허용된
  `(대상, 함수)` 쌍으로만 실행을 전달합니다.
- **신뢰는 운영자의 승인이 아니라 체인 조회에서.** 렌더링할 때마다 GIWA DojangScroll에서 생성자의 DOJANG
  인증을 읽고([`packages/core/src/dojang.ts`](packages/core/src/dojang.ts)), 모든 블록이 레지스트리에
  있는지 확인합니다. 누구나 같은 조회를 직접 할 수 있습니다.
- **체인 콜.** 카드 한 장에 블록 최대 5개, 체인을 넘나들고(Ethereum Sepolia 브리지 → GIWA), 토큰 승인은
  카드가 처리하며, 지갑이 EIP-5792 배치를 지원하면 한 번의 승인으로 실행됩니다.
- **크리에이터가 배포자이고 보상을 받습니다.** 라우터를 거치는 ETH·토큰 호출에는 입력 금액에 포함된 1%
  커미션이 있고 그 70%가 카드 생성자 몫이며 라우터에서 인출합니다. 파트너 컨트랙트가 지원하면(Ammora) 생성자를 리퍼러로도 넘깁니다.
  실행과, 내 카드가 실행될 때 MOI 포인트가 쌓입니다.
- **한 곳에 묶이지 않습니다.** 같은 링크가 웹(`/b/{shortId}`)과 X 타임라인에서 같은 카드로 열립니다. calls
  API(`GET` 카드 / `POST` 서명 전 트랜잭션)로 다른 렌더러도 같은 일을 할 수 있습니다.

## 작동 방식

```mermaid
flowchart LR
  C[생성자] -- "블록 선택, 서명 (가스 없음)" --> W["JEBI 웹 앱<br/>Next.js: /compose, /b/{id}, calls API"]
  W --- DB[(PostgreSQL<br/>카드, 포인트)]
  W -- "레지스트리, DOJANG 조회" --> G
  V[보는 사람] --> S["사이트의 카드<br/>/b/{id}"]
  V --> X["X 타임라인 속 카드<br/>크롬 확장 프로그램"]
  S & X -- "GET 카드, POST 서명 전 tx" --> W
  S & X -- "지갑이 서명·전송" --> G["GIWA Sepolia<br/>JebiRouter · JebiRegistry · 파트너 컨트랙트"]
  W -. "대납 민트 (릴레이어)" .-> G
```

1. 생성자가 블록을 조합하면, 서버가 생성자 서명을 확인한 뒤 짧은 id로 카드를 저장합니다.
2. 렌더러(사이트나 확장 프로그램)가 카드를 가져오고(`GET /api/calls/{id}`, 실시간 신뢰 정보 포함), 단계마다
   서명 전 트랜잭션을 요청합니다(`POST /api/calls/{id}`).
3. 보는 사람의 지갑이 서명해 보냅니다. 라우팅되는 단계는 JebiRouter를 거쳐 커미션이 붙고 생성자에게
   적립됩니다. 서버는 영수증을 온체인에서 확인한 뒤 MOI 포인트를 적립합니다.

자세히 (영문): [docs/overview.md](docs/overview.md), [docs/protocol.md](docs/protocol.md) (calls API 와 stats API; 예시가 있는 같은 레퍼런스는 사이트의 [/guide/api][site-api]),
[docs/registry.md](docs/registry.md), [docs/contracts.md](docs/contracts.md), [docs/web.md](docs/web.md),
[docs/extension.md](docs/extension.md), [docs/operations.md](docs/operations.md),
[docs/deployment.md](docs/deployment.md).

## GIWA Sepolia 컨트랙트

체인 ID 91342. 기준 파일: [`contracts/deployments/giwa-sepolia.json`](contracts/deployments/giwa-sepolia.json)
(주소, 생성자 인자, 배포 트랜잭션, 컴파일러 설정). 소스 검증 상태는 2026-11-29에 GIWA 익스플로러 API로 확인했습니다.

| 컨트랙트 | 주소 | 하는 일 | 소스 검증 |
| --- | --- | --- | --- |
| JebiRouter | [`0x7E05B723abf92141474b7cF6d54c4447828c6f65`](https://sepolia-explorer.giwa.io/address/0x7E05B723abf92141474b7cF6d54c4447828c6f65#code) | 커미션 라우터: 허용된 호출에 라우팅 금액을 그대로 전달하고 그 금액에 1% 수수료 부과(상한 5%), 수수료의 70%는 카드 생성자 몫, 인출식 | 예 |
| JebiFeeVault | [`0xd70Dd6CBB043e447c429f8bb31F046dE6A3AEd58`](https://sepolia-explorer.giwa.io/address/0xd70Dd6CBB043e447c429f8bb31F046dE6A3AEd58#code) | 토큰 커미션을 인출 전까지 보관. 라우터가 생성 | 예 |
| JebiRegistry | [`0x4668a1dd990041Bc187ac50cb788B0882c3B7f12`](https://sepolia-explorer.giwa.io/address/0x4668a1dd990041Bc187ac50cb788B0882c3B7f12#code) | 온체인 블록 레지스트리: 블록 상태와 스펙 해시. 컨트랙트 소유자가 직접 제안 가능 | 예 |
| JebiNames | [`0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc`](https://sepolia-explorer.giwa.io/address/0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc#code) | DOJANG 인증 지갑당 하나의 양도 불가 `.jebi` 이름. MOI에서 X 핸들 해석 | 예 |
| JebiNFT | [`0xf91DF55310F03943E5aE8737D0F68Fe137819692`](https://sepolia-explorer.giwa.io/address/0xf91DF55310F03943E5aE8737D0F68Fe137819692#code) | "JEBI Gourd" 샘플 NFT, 무료·소유자 없음. 민트 블록이 사용 | 예 |
| VerifyingPaymaster | [`0x3bbd9429295340fE252F9ceAD9aAFa4763da144a`](https://sepolia-explorer.giwa.io/address/0x3bbd9429295340fE252F9ceAD9aAFa4763da144a#code) | ERC-4337 페이마스터(EntryPoint v0.8, eth-infinitism 샘플, GPL-3.0). 대납 user operation용 | 예 |
| JebiPost | [`0xdE9DeD654716D749F7EE14A613f3083623971c05`](https://sepolia-explorer.giwa.io/address/0xdE9DeD654716D749F7EE14A613f3083623971c05#code) | X 게시물을 NFT로 민트, 게시물당 한 번(확장 프로그램의 *Mint this post*). 소유자 없음 | 예 (익스플로러에 소스, 이 저장소에는 없음) |

JEBI가 읽는 GIWA 컨트랙트: EAS `0x4200000000000000000000000000000000000021`, DojangScroll
`0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9`, EntryPoint v0.8 `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108`.
파트너 컨트랙트는 [레지스트리 페이지][site-registry]에 블록별로 있습니다. 은퇴한 컨트랙트는 매니페스트의
`legacy` 항목과 [docs/contracts.md](docs/contracts.md#legacy)에 있습니다.

## 저장소 구조

```
apps/
  web/          Next.js 앱: 사이트(/, /explore, /b/{id}, /compose, /points, /registry,
                /registry/performance, /guide, /guide/api), calls API, stats API, 가스 대납(릴레이어,
                페이마스터), 포인트, Prisma 스키마와 마이그레이션
  extension/    크롬 MV3 확장 프로그램(WXT): X 타임라인 속 카드, 게시물별 JEBI 메뉴, 패널
packages/
  core/         공용 로직: 체인 상수, 블록 레지스트리 시드, 트랜잭션 빌더, DOJANG 조회,
                라우터·대납 인코딩, 배포 주소(매니페스트에서 생성)
  ui/           카드 컴포넌트(BakCard)와 CSS. 사이트와 확장 프로그램이 함께 사용
contracts/      Hardhat: JebiRouter, JebiRegistry, JebiNames, JebiNFT, 벤더링한 VerifyingPaymaster,
                배포 매니페스트, 스크립트, 테스트
docs/           개발자 핸드북(영문). 감사 보고서는 docs/audit/
design/         디자인 시스템 "Rail": 토큰, 로고, 폰트, 사진
render.yaml     웹 서비스용 Render 블루프린트 (render.bundler.yaml: 선택적 번들러)
```

## 기술 스택

- **웹:** Next.js 16 (App Router), React 19, Tailwind CSS 4, wagmi 2 + viem 2 (EIP-6963 기반 자체 지갑 선택기), TanStack Query
- **데이터:** PostgreSQL, Prisma 6
- **확장 프로그램:** WXT 0.20, Chrome Manifest V3, React 19, Shadow DOM
- **컨트랙트:** Solidity 0.8.28, Hardhat 2.29, OpenZeppelin 5.6.1; ERC-4337 EntryPoint v0.8, EIP-7702, EIP-5792
- **테스트:** Vitest, Hardhat (Mocha/Chai)
- **체인:** GIWA Sepolia (OP Stack L2), 브리지 단계용 Ethereum Sepolia

## 로컬에서 실행

이 저장소를 깨끗하게 내보낸 사본에서 처음부터 끝까지 확인했습니다 (Linux, Node 22.23, pnpm 10.33, PostgreSQL 16).

**준비물:** Node.js 22 이상, pnpm 10 (`corepack enable` 이 고정된 버전을 씀), PostgreSQL 14 이상, 확장
프로그램용 크롬. 인터넷 연결 (GIWA RPC, 컨트랙트 테스트가 처음 한 번 solc 0.8.28을 내려받음).

```bash
# 1. 설치
pnpm install --frozen-lockfile

# 2. 데이터베이스 (어떤 PostgreSQL이든 됩니다. 아래는 로컬 서버에 role "jebi" / database "jebi" 생성)
sudo -u postgres psql -c "CREATE ROLE jebi LOGIN PASSWORD 'jebi' CREATEDB"
sudo -u postgres createdb -O jebi jebi

# 3. 환경 변수
cp apps/web/.env.example apps/web/.env
# 그리고 apps/web/.env 수정:  DATABASE_URL="postgresql://jebi:jebi@localhost:5432/jebi"
```

선택: 라이브 사이트처럼 동작하게(커미션 라우터, 온체인 레지스트리 표시) 배포 주소를
덧붙입니다 (뒤의 줄이 앞의 빈 값을 덮어씁니다).

```bash
cat >> apps/web/.env <<'EOF'
JEBI_ROUTER=0x7E05B723abf92141474b7cF6d54c4447828c6f65
JEBI_REGISTRY=0x4668a1dd990041Bc187ac50cb788B0882c3B7f12
EOF
```

가스 대납과 페이마스터는 로컬에서 꺼져 있습니다. 비밀 키가 필요합니다([docs/operations.md](docs/operations.md)).

```bash
# 4. Prisma 클라이언트와 마이그레이션
pnpm --filter web exec prisma generate
pnpm --filter web exec prisma migrate deploy

# 5. 개발 서버: http://localhost:3000
pnpm --filter web dev
```

확인: <http://localhost:3000/api/health> 가 `"ok":true`, `"database":"ok"` 를 돌려줍니다.

새 데이터베이스에는 카드가 없습니다. 다른 터미널에서 일회용 키로 서명해 쇼케이스 카드 7장을 게시합니다
(`--check` 는 이어서 모든 단계를 한 번씩 빌드해 봅니다):

```bash
CREATOR_KEY=$(cd apps/web && node -e "console.log(require('viem/accounts').generatePrivateKey())") \
  node apps/web/scripts/seed-showcase.mjs http://localhost:3000 --check
```

**테스트** (전체 워크스페이스. `apps/web/.env` 가 데이터베이스를 가리키면 Postgres를 쓰는 이미지 테스트도
돌고, 아니면 건너뜁니다):

```bash
pnpm -r test
```

2026-11-30 에 664개 모두 통과했습니다: contracts 113, `@jebi/core` 125, `@jebi/ui` 73, extension 130,
web 223 (DB가 없으면 Postgres 이미지 테스트 3개는 건너뜀). 사이트 프로덕션 빌드: `pnpm --filter web build`.

**확장 프로그램:**

```bash
cp apps/extension/.env.example apps/extension/.env     # WXT_API_BASE=http://localhost:3000
pnpm --filter extension build                           # apps/extension/.output/chrome-mv3 생성
```

`apps/extension/.output/chrome-mv3` 를 **Load unpacked** 로 불러옵니다(9단계). `apps/extension/.env` 값은
빌드할 때 박히므로 바꾼 뒤에는 다시 빌드하고 다시 로드합니다. MOI에서 `.jebi` 이름을 해석하려면
`WXT_JEBI_NAMES=0x77750c7f9DBA2D4E71e9EF0Fd36bAa83085Ce6cc` 를 넣습니다. 사이트가 배포하는 zip은
`WXT_API_BASE=https://jebi.app` 과 다른 사이트 호스트를 `WXT_EXTRA_HOSTS` 에 넣어 빌드합니다.
[docs/extension.md](docs/extension.md) 참고.

**컨트랙트:** `pnpm --filter @jebi/contracts test`. JEBI를 실행하는 데 재배포는 필요 없습니다. 배포 절차는
[contracts/README.md](contracts/README.md)에 있습니다.

## 보안

- **테스트넷 전용.** 모든 것이 테스트 ETH로 GIWA Sepolia에서 동작합니다. 이 저장소에 있는 어떤 주소에도
  실제 자산을 보내지 마세요.
- **한 것:** 컨트랙트와 웹 앱에 대한 내부 공격자 관점 리뷰, 각각의 발견 사항과 권고 수정:
  [docs/audit/contracts-audit.md](docs/audit/contracts-audit.md),
  [docs/audit/web-audit.md](docs/audit/web-audit.md). 수정은 이후에 반영되었고 회귀 테스트가 있습니다
  (`contracts/test/`, `apps/web/test/regression/`). 보고서는 리뷰 당시의 코드를 설명합니다. **제3자 감사가
  아닙니다.**
- **아직 안 한 것:** 외부 감사(메인넷 전 필수), 관리자 키를 멀티시그와 타임락(라우터·수수료 변경) 뒤로 옮기기.
  현재 관리자 키 하나가 JebiRouter, JebiRegistry, JebiNames(허용 attester만), 페이마스터를 소유합니다. 그
  권한은 [contracts/README.md](contracts/README.md#trust-model)에 있으며, 사용자 자금이나 생성자에게 적립된
  수수료를 가져갈 수는 없습니다.
- **남용 방지:** 가스 대납과 포인트에 지갑별·전체 일일 한도, API 요청 제한, 카드 생성 시 생성자 서명 필수.
- **헤더:** 페이지는 HSTS, `X-Frame-Options: DENY` / `frame-ancestors 'none'`, `nosniff`, referrer policy,
  permissions policy 와 함께 서빙되고(`apps/web/next.config.ts`), API 응답은 `default-src 'none'` 을 더합니다
  (`apps/web/src/lib/cors.ts`).
- 초기 데모 지갑 두 개는 개발 중 키가 공유되었으므로 공개된 것으로 취급하며, 은퇴한 컨트랙트만 소유합니다
  ([docs/wallets.md](docs/wallets.md)).

## 로드맵

현재 테스트넷에서 동작: 웹과 X의 카드, 블록 18개, 체인 콜, 커미션 라우터(ETH와 토큰), 온체인 레지스트리,
민트 가스 대납, MOI 포인트, 블록별 성과 대시보드와 stats API, `/points` 의 크리에이터 수익과 인출, 휴대폰용
지갑 앱 연결이 있는 단독 카드 페이지, `/guide/api` API 레퍼런스. 코드와 테스트로 만들었지만 실제 지갑으로는
아직 확인하지 않은 것: 한 번의 확인으로 묶는 체인 콜(EIP-5792), 지갑이 주도하는 페이마스터 가스 대납, 지갑 앱
딥링크, 실제 X 계정에서의 확장 프로그램. 다음:

1. **신뢰:** 지금은 큐레이션된 블록 → 컨트랙트 소유자가 직접 블록 제안(JebiRegistry가 지원, JEBI가 검토) →
   제출된 컨트랙트의 자동 사전 심사.
2. **노출면:** 확장 프로그램은 [크롬 웹스토어][store]에 출시됨, GIWA Wallet 출시 후 지갑 안 기본 렌더링, 메신저(텔레그램)와 임의 사이트 임베드.
3. **메인넷:** 외부 감사, 멀티시그와 타임락, 그다음 GIWA 메인넷.

## 팀

- **James Kim** — 비즈니스 & 전략
- **Chong Lee** — 엔지니어링

## 라이선스

MIT — [LICENSE](LICENSE) 참고. `contracts/contracts/vendor/account-abstraction/` 아래 벤더링한
eth-infinitism 계정 추상화 파일은 원본대로 GPL-3.0입니다([contracts/README.md](contracts/README.md#licences)).
