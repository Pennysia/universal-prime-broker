# DFlow fixtures

Every `*.constructed.json` file in this directory is **constructed from the documented DFlow
Trading API OpenAPI 3.1 schema** (`https://pond.dflow.net/resources/trading-api/openapi.json`,
checked 2026-12-11) and the on-chain Anchor IDL of `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH`
(`Cp2dCjxCWdktak2JiSrh87X6sz31EnDVKoTGtsHJvhYq`, read 2026-12-11).

None of these files is a recorded live API response; live verification requires `DFLOW_API_KEY`
and is covered by `../dflow.live.test.ts`.
