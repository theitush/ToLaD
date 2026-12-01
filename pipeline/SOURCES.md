# Data sources (mammals v0)

**Policy (Ita, #429):** licences don't rule a source out; we credit every source and take down on request. The page's own list, one line per source, is [`web/src/fan/sources.ts`](../web/src/fan/sources.ts): a new source adds a line there.

All inputs are downloaded by `uv run tolad-fetch` into `data/raw/<source>/`, which is gitignored.
Each source gets its own directory. The downloads are only parsed by `pipeline/tolad_pipeline/`, never executed.
On the first download, `pipeline/sources.lock.json` records each file's URL, retrieval date, size and sha256. Later fetches verify against it, and a mismatch fails the fetch.

Rebuild everything from the raw downloads:

```sh
make -C pipeline          # fetch (verify checksums) + build + decoder round-trip test
# or step by step
cd pipeline && uv run tolad-fetch && uv run python -I -m tolad_pipeline.build && node --test decoder/test/roundtrip.test.mjs
```

Outputs go to `data/mammals/`: `skeleton.tld`, `t/<id>.tld`, `debug_top.json` and `stats.json` (match rates, fits, sizes, spot checks).
The format is described in [FORMAT.md](FORMAT.md).

## Inputs

All files below were retrieved on **2026-10-09**.

| Source | What we use | Pinned URL | sha256 | License |
|---|---|---|---|---|
| Open Tree of Life synthesis **v16.1** (`opentree16.1`, 2025-12-20) | Mammalia subtree (`ott244265`), topology and taxon names | `POST https://api.opentreeoflife.org/v3/tree_of_life/subtree` `{"node_id":"ott244265","format":"newick","label_format":"name_and_id","height_limit":-1}` → `opentree/mammalia_subtree.json`. The build checks `about.json` says `opentree16.1` | `57ea09e8ed94572c68c71ee0564f68a647dacb3055ebf481a2164299041a6823` (subtree), `aa8103ee…b317c` (about) | CC0 |
| Open Tree Taxonomy **3.7.3** (`3.7draft3`) | Ranks, `extinct` flags and synonyms for the ids in the subtree | https://files.opentreeoflife.org/ott/ott3.7.3/ott3.7.3.tgz | `7603aeb68ff45749773b4885811b1280d057f8c178b93bd903849fb7f237dfb3` | CC0 |
| Upham, Esselstyn & Jetz 2019, *PLoS Biol* 17:e3000494 (MamPhy v1) | Node-dated MCC tree, `…Completed_5911sp_topoCons_NDexp_MCC_v2_target.tre`. Node heights come from the TreeAnnotator `height` and `height_95%_HPD` fields. Also the species taxonomy table | `https://raw.githubusercontent.com/n8upham/MamPhy_v1/740b70189c77fc168be17bd6ade204c755bcb19b/_DATA/…` (commit pinned). Same files as Dryad doi:10.5061/dryad.tb03d03 | tree `480017aa53a786858d455c5881db7f2d1eeea9f8a174d7e4ff498a1c55745d3f`, taxonomy `cffe4e02b013c338145d9b091f9da2f8b9d0d365a5b8e05d1efccf26a51b5134` | CC0 (Dryad) |
| Álvarez-Carretero et al. 2022, *Nature* 602:263, "A species-level timeline of mammal evolution integrating phylogenomic data". Retrieved **2026-10-11** | The 4,705-taxon MCMCtree timetree (4,071 binomials; some tips are subspecies): posterior mean node ages and 95% CIs (`[&95%={lo, hi}]`), in units of 100 Myr. Fetched only, not yet read by the build: the recommended age source for the dated tree (`research/dated-tree-sources.md`, ToLaD#145) | `https://raw.githubusercontent.com/sabifo4/mammals_dating/4c564448c0a99f84aa78f34f05dc24b926cdcbf6/02_SeqBayes_S2/03_Generate_final_mammal_tree/4705sp.tree` (commit pinned) → `alvarez/4705sp_mammal-time.tree`. Byte-identical to `timetrees/01_step2/4705sp_mammal-time.tree` in the authors' figshare deposit doi:10.6084/m9.figshare.14885691 (checked 2026-10-11) | `c2914c4f99742bdabd58c17d89ebb9b67b34f0d3c1dd8c8caf35ee1a33f85aa8` | CC BY 4.0 (the figshare deposit; the GitHub repo's GPL-3.0 covers its code) |
| PHYLACINE 1.2.1 (Faurby et al. 2018, *Ecology* 99:2626) | Body mass for 5,831 species, including late-Quaternary extinct ones. IUCN status (`EP`/`EX` = extinct → gray). Marine flag. Synonymy table | `https://raw.githubusercontent.com/MegaPast2Future/PHYLACINE_1.2/2fb87f0b994ee82daa6691931f15971535322a2e/Data/{Traits/Trait_data.csv, Taxonomy/Synonymy_table_valid_species_only.csv}` | traits `ab035a8fab3d18673dea1d4a56f741e3ea9f8ba460461c7a1e738621ca315ec7`, synonyms `3a3c624ec31f609f56f0d7f177f2c380c1d1db8b9eb872a11ac46d2044d1c427` | CC0 (Dryad doi:10.5061/dryad.bp26v20) |
| PHYLACINE 1.2.1 range maps (Faurby et al. 2018; present-natural method: Faurby & Svenning 2015, *Diversity Distrib.* 21:1155). Retrieved **2026-10-11** | Current and present-natural range rasters for all 5,831 species (`Data/Ranges/{Current,Present_natural}/<Genus_species>.tif`: 360 × 142 Behrmann equal-area grid, ~96.5 km cells of 9,312 km², 1 = range), and `Data/Ranges/Spatial_metadata.csv` (PHYLACINE's own cell counts and certainty level, used as a cross-check: the raster sums match it for every species). The release asset is an uploaded file, so its bytes are fixed; its `Data/Ranges` tree is identical (git tree `7555039`) to the one at the commit pinned above. Read in place with `zipfile` + `tifffile` (LZW via `imagecodecs`); nothing is extracted. The same rasters, run-length packed per species, are the card's globe (ToLaD#267): `make globe` (`globe.py`) writes only `data/mammals/ranges.json` (5,630 of the dated tree's species matched by name, PHYLACINE synonym or OTT synonym; 1.8 MB, 0.34 MB gzipped) | https://github.com/MegaPast2Future/PHYLACINE_1.2/releases/download/v1.2.1/PHYLACINE_1.2.1.zip → `phylacine/PHYLACINE_1.2.1.zip` (106 MB) | `6f37526e6b5871d1a24fac5aa868835735359af902e1f555d1d7dfd1c8075e01` | CC0 |
| COMBINE (Soria et al. 2021, *Ecology* 102:e03344), figshare v4 | Generation length: Pacifici et al. 2013 values, reported and phylogenetically imputed. Population density and adult mass | https://ndownloader.figshare.com/files/27703263 (reported), …/27703266 (imputed) | `14ace2dff03b71c20dc923a9eb293aaadc29934e21c6f11fa30d1b70e5abab92`, `b576cfd9f12b1441eb564bbf7acb65f06e676108aa0651aed9594585e7ff65f9` | CC BY 4.0 |
| The IUCN Red List of Threatened Species, **version 2026-1** (IUCN 2026), as GBIF's Darwin Core checklist (doi:10.15468/0qnb58, published 2026-07-28). Retrieved **2026-10-11** | Every mammal's, bird's and reptile's Red List category (`distribution.txt` threatStatus), the year of its current assessment (its citation in `taxon.txt`) and the IUCN taxon and assessment ids (its iucnredlist.org URL): the `RLST` section, ToLaD#48 (`redlist.py`, FORMAT.md "RLST"; the birds and reptiles of `data/amniotes` by the same rule, ToLaD#600). PHYLACINE 1.2's status column (IUCN 2016-3) fills in where the 2026-1 list has no match. Every mammal's and reptile's English name (`vernacularname.txt`, the preferred English name, else the first English one; ToLaD#145, #592). The amniote build also takes the birds' and reptiles' Extinct (lost since 1500) and their synonyms. The versioned file is fixed (`iucn-latest.zip` next to it moves). Read in place with `zipfile`; only the mammal, bird and reptile rows are used. The IUCN website itself refuses scripted reads (HTTP 403) | https://hosted-datasets.gbif.org/datasets/iucn/iucn-2026-1.zip → `redlist/iucn-2026-1.zip` (21 MB) | `2ed2c5f75667fa2dee9dc718406b5ba094fa9312e548934916b16c0c509ccb7d` | CC BY 4.0 (as published on GBIF) |
| PanTHERIA 1.0 WR05 (Jones et al. 2009, *Ecology* 90:2648) | Population density, geographic range area (`26-1_GR_Area_km2`), mass | https://esapubs.org/archive/ecol/E090/184/PanTHERIA_1-0_WR05_Aug2008.txt | `36e64314cae0394a966a63b949504d1975ac5c5629e05e36c1b139b3348f044a` | ESA Ecological Archives data paper. No explicit license; used for derived estimates with attribution |
| Paleobiology Database | Accepted, regular-preservation (no form or ichno taxa) Mammalia species and genera, with first/last appearance (`show=app,parent,class`) | `https://paleobiodb.org/data1.2/taxa/list.json?base_name=Mammalia&rank=species&taxon_status=accepted&pres=regular&show=app,parent,class&vocab=pbdb` (and `rank=genus`) | species `2b305dfbc722e91e272ff03fdef972f3fbaca0fb512b371bbe589d160999e1bc`, genera `49f271f778d1fb4e26b10dd1c1f19c8f64a7d0e377b07c513300c68c5b1760dd` (after the fetcher zeroes PBDB's volatile `elapsed_time` field, see below) | CC BY 4.0 |
| Greenspoon et al. 2023, *PNAS* 120:e2204892120, data and code release v1.0 (Zenodo doi:10.5281/zenodo.7594807) | Census anchors: global population reports for 392 land species (`data/species_w_pop_reports.csv`, mostly IUCN Red List assessments) and the marine species with a report (`data/marine_data/wild_marine_pop_error.csv`). Their per-species model estimates for the other land species (`results/wild_land_mammal_biomass.csv` with masses from `data/all_species_list.csv`). Wild land biomass and individuals per order (`results/results_grouped_by_order.csv`). Dogs 1e9 and cats 6e8 (`data/domesticated_data/pets_rats_mouse.csv`). The zip is only opened with `zipfile` and read as CSV | https://zenodo.org/api/records/7594807/files/mammal_biomass-master.zip/content → `greenspoon/mammal_biomass-master.zip` | `b076b5c6b401196401eda8703ea12f7353ca86e38a03096eaaee0202dfac7a6c` | CC BY 4.0 |
| Zoonomia: Wilder et al. 2023, *Science* 380:eabn5856, "The contribution of historical processes to contemporary extinction risk in placental mammals" (PMC10184782). Retrieved **2026-10-11** | Table S1: genome-wide heterozygosity (heterozygous sites per callable base, length-weighted over 50-kb windows) of one sequenced individual for 209 of its 241 placental species, plus outbred heterozygosity and sample status (wild / captive / domestic). Layer 2 of the estimate stack, a **cross-check only** (ToLaD#63): `stats.json` → `diversity_crosscheck`, never the counts or curves. Europe PMC serves the supplement as a zip it rebuilds per request (new timestamps, new bytes), so `tolad-fetch` keeps only the member `NIHMS1893031-supplement-Table_S1.xlsx` under a fixed name and the lock pins that member (`ZIP_MEMBERS` in `fetch.py`). Read with `openpyxl` | https://www.ebi.ac.uk/europepmc/webservices/rest/PMC10184782/supplementaryFiles → `zoonomia/Wilder2023_Table_S1.xlsx` (146 kB) | `11f6b821452304516bbd66260861bbe8c36c14a9ae71b72575be50502d7bf379` | CC BY 4.0 |
| Bergman et al. 2023, *Nat Commun* 14:7679, "Worldwide Late Pleistocene and Early Holocene population declines in extant megafauna are associated with Homo sapiens expansion rather than climate change" (PMC10667484). Retrieved **2026-10-11** | PSMC Ne histories of one genome of each of 139 extant megafauna species: Supplementary Data 3 (sample, years ago, Ne, in the paper's scaling) and Supplementary Data 1 (each sample's mutation rate per generation and generation time). Layer 3 of the estimate stack, bulk (ToLaD#64, `genomic.py`): the deep past of ~100 species, see `pipeline/history/README.md`, "Bulk genomic deep past". Both files are served as static files by Springer and are byte-stable | https://static-content.springer.com/esm/art%3A10.1038%2Fs41467-023-43426-5/MediaObjects/41467_2023_43426_MOESM4_ESM.csv → `bergman/Bergman2023_SupplementaryData1.csv` (33 kB); …/41467_2023_43426_MOESM6_ESM.txt → `bergman/Bergman2023_SupplementaryData3.txt` (213 kB) | `2cd7dcb6708ae90bfacd7077a5da5c03f48bb5a319d365b9bd9973f049fcacab`; `69e601736635fdf3ce2badfd439a5441156b7438e591bf39344fb3723110a2d3` | CC BY 4.0 |
| Bergeron et al. 2023, *Nature* 615:285-291, "Evolution of the germline mutation rate across vertebrates" (PMC9995274). Retrieved **2026-10-11** | Pedigree (trio) germline mutation rates of 68 vertebrates, Supplementary Tables 1-9; Table 9 gives each species' rate per generation modelled at its generation time and per year. The per-lineage mutation rate of the genetic layers 2 and 3 (ToLaD#74, #75, `mutation.py`): a fit of the 32 mammals' per-year rate on generation time, with per-order offsets; see `pipeline/history/README.md`, "Deep past". Served as a static file by Springer | https://static-content.springer.com/esm/art%3A10.1038%2Fs41586-023-05752-y/MediaObjects/41586_2023_5752_MOESM5_ESM.xlsx → `bergeron/Bergeron2023_SupplementaryTables.xlsx` (886 kB) | `5bb7ed865ad7ef1510473828227f85bab5100ff444563d85501c521fc1775b56` | CC BY 4.0 |
| FAOSTAT QCL (crops and livestock), bulk normalized | World livestock **stocks** (element 5111), latest year (2024): cattle, sheep, goats, pigs, buffalo, horses, asses, camels | https://bulks-faostat.fao.org/production/Production_Crops_Livestock_E_All_Data_(Normalized).zip | `c5835418c18f9322e7decbd6800f93a216eaae3cdfa31acb08f0518c0c6d6853` | CC BY 4.0 (FAO open data) |
| UN World Population Prospects 2024, medium variant | World population on 1 July 2026 (alive humans) and annual births 2022–2026 | https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20(Standard)/CSV_FILES/WPP2024_Demographic_Indicators_Medium.csv.gz | `286ac36bb1415e2e1ade03acfef0a29f0e4c087e2f78e38c48f50c5df89082bc` | CC BY 3.0 IGO |
| Mammal Diversity Database **v2.5** (MDD, American Society of Mammalogists; Zenodo doi:10.5281/zenodo.21654811, released 2026-07-28). Retrieved **2026-10-14** | The current list of 6,904 mammal species (6,774 living wild, 17 domestic, 113 recently extinct): name, genus/family/order, English name, extinct and domestic flags, nominal names (synonyms), original combination, MSW3/CMW names, IUCN category with the name it was assessed under. The living species our 2017-era backbone lacks are grafted on their genus (`mdd.py`, ToLaD#278; see "Known quirks"). Read as CSV | https://zenodo.org/api/records/21654811/files/MDD_v2.5_6904species.csv/content → `mdd/MDD_v2.5_6904species.csv` (9.3 MB) | `0d07a7e9409712fa86c1e3afadcf4c67bf4f9e16d5693a878e11ec1bf6860493` | CC BY 4.0 |
| PRB, "How Many People Have Ever Lived on Earth?" (Kaneda, Greenbaum & Haub, Nov 2022) | Table 1 benchmarks: births between benchmarks, 117,020,448,575 total through 2022. The figures are copied into `anchors.py`, and the build checks they still appear in the pinned page | https://www.prb.org/articles/how-many-people-have-ever-lived-on-earth/ | `3e39289adcb6759687d5a71b100a12e472799b57a31cbe1aa1fb8ebaef0ac1b4` | © PRB. Facts cited with attribution |
| Wikidata (Wikidata Query Service, SPARQL). Retrieved **2026-10-12** | Per species row of the dated tree (17,189: living and dated fossils): the item by taxon name (P225), else by OTT id (P9157), else by an OTT synonym; its English Wikipedia sitelink and its picture (P18), and for an item with no English article the article of its taxon-synonym links (P1420). Its own step, `make wiki` (`wiki.py`, ToLaD#182): writes only `data/mammals/wiki.json` (species → `{wp, img, file}` or null). The pictures are hotlinked from upload.wikimedia.org (330 px thumbnails), never copied. The live database changes, so the query results are the pin: rows sorted, re-queried only with `--refresh` | `POST https://query.wikidata.org/sparql` (the queries are in the snapshot) → `wikidata/taxa.json` | `1f306d77778457585bd4aecb790e0827ea08eb1dcb4917d70e275704439c1609` | CC0 (Wikidata); each picture's own licence is on its Commons file page, linked as its credit |
| PhyloPic API v2 (build 562, T. Michael Keesey et al.). Retrieved **2026-11-18** | The silhouettes inside Amniota (6,303 images), each with the nodes it illustrates (names, Open Tree Taxonomy ids, PBDB taxon numbers, the node's primary image), its contributor, artist and licence. Its own step, `make phylopic` / `make phylopic-amniotes` (`phylopic.py`, ToLaD#577): for every species `wiki.json` has no picture for, its own outline, else its genus's, else the nearest relative's up the dated tree (or that group's own); writes only `data/<tree>/phylopic.json`. Hotlinked from images.phylopic.org (192 px thumbnails, 512 px rasters), never copied. The live database changes, so the answer is the pin: rows sorted, re-asked only with `--refresh` | `GET https://api.phylopic.org/images?build=562&filter_clade=<Amniota>&embed_items=true&embed_nodes=true&page=0..131` → `phylopic/amniota.json` | `2a6ec4d4915230b752f0ad38e085de279ba91167c01cbc0f85f768f0a7316511` | Each image its own: CC0 1.0, Public Domain Mark 1.0, CC BY 3.0/4.0, CC BY-SA 3.0, CC BY-NC 3.0 or CC BY-NC-SA 3.0; the card credits PhyloPic, the artist and the licence |

### Literature constants (no file)

| Constant | Value | Source |
|---|---|---|
| Wild mammal biomass, reported next to the model's totals | land 20 Mt (95% CI 13–38), marine 40 Mt (wet) | Greenspoon et al. 2023, *PNAS* 120:e2204892120 (doi:10.1073/pnas.2204892120) |
| Mammalia effective duration, used for the ghost-lineage top-down total | T_eff = 1.5e8 yr at modern-equivalent abundance | research/02-population-estimates.md §2.3 (grade C derivation) |
| Ne/N for the genetic layers 2 and 3; the flat mutation rate | Ne/N = 0.1, range 0.3–0.05. μ = 1.0e-9 per site per year is now only the fallback (no Bergeron table on disk) and the reference the per-lineage rate's factor is quoted against; the rate itself is per lineage (Bergeron et al. 2023, above) | Frankham 1995, *Genet. Res.* 66:95; Armstrong et al. 2025, *Genome Biol. Evol.* 17:evaf060 (Pantherinae pedigree rates) |
| Allometry forms | density ∝ M^b (Damuth 1981), generation ∝ M^d (Brook & Bowman 2005; Hatton et al. 2019) | Coefficients are refit on COMBINE + PanTHERIA in each build and written to `stats.json` → `fits` |

### Considered, not used

- **Pacifici et al. 2013 on Dryad** (doi:10.5061/dryad.gd0m3): Dryad now refuses scripted downloads (HTTP 401/403). The same generation lengths come in through COMBINE.
- **AnAge** (HAGR): its license terms are unclear, and COMBINE + PanTHERIA already cover longevity and maturity.
- **OneZoom dated tree** (Duke et al. 2026): for all-life scale-out (plan step 5). Upham is the better mammal source.
  Its mammal ages are erratic against fossil-calibrated estimates (crown Canidae 32 Ma, Placentalia 129 Ma; `research/dated-tree-sources.md`).
- **TimeTree 5** (Kumar et al. 2022): closest to the fossil-calibrated consensus, but its terms forbid redistributing its data "and its transformations". Spot checks only for the mammals; the amniote build cites five of its pairwise medians as hand values (below, "The amniote build").

## Amniote inputs (ToLaD#535)

Step 1 of the amniote build order in [`research/amniote-sources.md`](../research/amniote-sources.md) (ToLaD#519): every amniote source a script can fetch, pinned. `make fetch-amniotes` (`uv run tolad-fetch --set amniotes`; `RAW=<dir>` for another raw root) downloads them into `data/raw/amniotes/<source>/`, with the OTT 3.7.3 tarball and Open Tree's `about.json` it needs, and cuts OTT's Amniota. Plain `make` / `tolad-fetch` and the mammal build neither fetch nor read them. All retrieved **2026-11-17**; the lock also records each URL, size and, for a piece of a larger file, the `cut`.

| Source | What we use | Pinned URL | sha256 | License |
|---|---|---|---|---|
| Open Tree of Life synthesis **v16.1**, the Amniota subtree (`ott229560`) | Topology and taxon names of every amniote; the backbone the amniote steps join on (OTT ids) | `POST https://api.opentreeoflife.org/v3/tree_of_life/subtree` `{"node_id":"ott229560","format":"newick","label_format":"name_and_id","height_limit":-1}` → `amniotes/opentree/amniota_subtree.json` (1,615,238 B); the mammals' `opentree/about.json` pins the synthesis version for both | `9d6dbb030a634edbcddb2fc2185fc29fec26e9987c365c4facd0a1c6a3ef034e` | CC0 |
| Open Tree Taxonomy **3.7.3**, the Amniota cut | Ranks, `extinct` flags, synonyms and a group (Aves, Squamata, Testudines, Crocodylia, Mammalia, ...) for every amniote taxon. Not a download: `ott_amniota.py` cuts it from the pinned `ott3.7.3.tgz` above when it is missing, and the lock pins its output like a download (`derived_from`) | `amniotes/ott/amniota_taxonomy.tsv` (6,888,191 B), `amniotes/ott/amniota_synonyms.tsv` (1,995,067 B) | `0586d4af86200ffcbcde323d83715085a03ce3f2462ed95ecbe0c10b9d1269e1`, `a7e3d08b09a851d46fc9ff08e91075019a068820da11f11814c0bf13a8264947` | CC0 |
| AvesData **1.7** (McTavish et al. 2025, *PNAS* 122:e2409658122), Clements 2025 taxonomy | The birds' dated tree: the summary-dated MCC tree (11,167 tips); the number of input studies per tip (placed by data or by taxonomy); the Clements 2025 → OTT crosswalk (also Howard & Moore, BirdLife and IOC names) | `https://raw.githubusercontent.com/McTavishLab/AvesData/4af84f14f8f3df26bd4480202689b08ea0fc2c48/` + `Tree_versions/Aves_1.7/Clements2025/{summary_dated_clements.nex, studies_per_tip.txt}`, `Taxonomy_versions/Clements2025/OTT_crosswalk_2025.csv` (commit pinned) → `amniotes/avesdata/` | MCC `f973043745b1e56006136a5b4cabab1384f771a622c0282f68256ce02480bc42`, studies `388c9ca220034fe0067cfa043120d7fa455d14b9834f87304b6dc4c1cfc64ceb`, crosswalk `b9db44d58f24b059610109b132f652d97e1dfcb35866015bf501991445bf84b3` | CC BY 4.0 (AvesData); the Clements checklist's own terms are not stated. Credit: Clements JF et al. 2025, The eBird/Clements checklist of Birds of the World: v2025 |
| IOC World Bird List **15.2** (Gill, Donsker & Rasmussen (eds) 2026, doi:10.14344/IOC.ML.15.2) | The IOC list (163 species marked extinct) and its row-by-row cross-reference to Clements, AviList and HBW/BirdLife (AviList's own site refuses scripts, so it is read from here) | https://www.worldbirdnames.org/IOC_Names_File_Plus-15.2.xlsx, https://www.worldbirdnames.org/IOC_15.2_vs_other_lists.xlsx (versioned file names) → `amniotes/ioc/` | names `b3adbdc3f8f3e21bf8f0b5d5a52dcd79c8aa19e49b5441ac9dca74965f9aeb07`, cross-reference `1637a5b4948bec487ebc586924ecb4426811f0b645c9dfa73c17037d3b7147d3` | CC BY 3.0 Unported (stated on worldbirdnames.org) |
| The Reptile Database, checklist **October 2026** (Uetz P et al. (eds) 2026) | The reptile list: 12,687 species with order and family. No synonyms (OTT's are used) | https://www.reptile-database.org/data/reptile_checklist_2026_10.xlsx (a versioned file name) → `amniotes/reptiledb/` | `463275b93d1f2efc5dd467a120f380aa977d69ec7819a2cab2b7ae21a7bf88c5` | None stated; credited |
| Title et al. 2024, *Science* 383:918, "The macroevolutionary singularity of snakes" | The squamates' dated tree: the time-calibrated (ultrametric, constrained) tree of 6,885 species, all with DNA | `https://raw.githubusercontent.com/macroevolution/squamata/cff10111854513d2405144e40bee95476e84a8b7/data/1.tree_inference/mainTrees/squamates_Title_Science2024_ultrametric_constrained.tre` (commit pinned) → `amniotes/title2024/` | `269f8f0c8da3e950d6d4b8c40e4247d35b336d2c17cd21e8e596f73e93e54abe` | CC0 (Dryad doi:10.5061/dryad.p5hqbzkvb); the repo states none |
| Tonini et al. 2016, *Biol Conserv* 204:23, fully sampled squamate posterior | One posterior draw, the first tree of member `squam_shl_new_Posterior_9755.1000.trees`, as served (CRLF line ending). Read by HTTP range requests (`RANGE_CUTS` in `fetch.py`): the 1.9 GB zip itself is never downloaded | https://data.vertlife.org/squamatetree/squam_shl_new_Posterior_9755.1000-10000.trees.zip → `amniotes/tonini2016/tonini2016_posterior_9755_tree1.tre` (455,804 B) | `e0723d10a3b4d5eb0d084ab30fc94658ac662ea33b0ecf6fda7349e72cabd525` | CC0 (Dryad doi:10.5061/dryad.db005) |
| Colston et al. 2020, *BMC Evol Biol* 20:81 (Zenodo 4986456) | Turtles, crocodilians and tuatara dated: one named draw, the first of the 10,000 PASTIS trees (386 tips). Read by an HTTP range request (`RANGE_CUTS`): the 156 MB file is not downloaded | https://zenodo.org/api/records/4986456/files/archosauromorpha_PASTIS_386_10000.trees/content → `amniotes/colston2020/colston2020_pastis_tree1.tre` (15,584 B) | `746c893ae3b12130eb6d5b949bf0da190ac8c5f71014d2df13fce0602c7b879c` | CC0 |
| Lloyd's synapsid metatree (ProjectCalfFace), the basis of Hellert et al. 2023, *Nat Ecol Evol* 7:1903 | Fossil synapsid placements: the first of its 1,000 most-parsimonious trees (1,560 species tips; undated). Read by an HTTP range request (`RANGE_CUTS`) | `https://raw.githubusercontent.com/graemetlloyd/ProjectCalfFace/693779ca6d12dd197edbf5109884cbef8fcd0b2e/Trees/MPTs.tre` (commit pinned, 35 MB) → `amniotes/calfface_synapsid_metatree/mpt1.tre` | `24d32bf130a121e665c9073a22dbbb31b5e658f115c1ad4ba35177e03a58c9d2` | GPL-3.0 |
| Paleobiology Database, Amniota | Accepted, regular-preservation Amniota species and genera with first/last appearance: the mammals' query with `base_name=Amniota`. The fetcher zeroes the volatile `elapsed_time` as for the mammals | `https://paleobiodb.org/data1.2/taxa/list.json?base_name=Amniota&rank=species&taxon_status=accepted&pres=regular&show=app,parent,class&vocab=pbdb` (and `rank=genus`) → `amniotes/pbdb/amniota_{species,genera}.json` | species `6d1a5fecc2cd4db2a7e6c76ad96edf2ad08ae7628e9f758f6ac05076d82d1a74`, genera `bcf1d7c3ce85fb4e79c88b14557916659ea427b8ee03bad528f31eb9b7742b9c` | CC BY 4.0 |
| Callaghan, Nakagawa & Cornwell 2021, *PNAS* 118:e2023170118 (Zenodo 4723365 v1) | Per-species global abundance estimates of 9,700 birds with 95% CIs. Only `Tables/all_species_summary_table.csv` is kept from `Tables.zip` (`ZIP_MEMBERS`) | https://zenodo.org/api/records/4723365/files/Tables.zip/content → `amniotes/callaghan2021/all_species_summary_table.csv` | `330658698091fc5506720ae2f0848246bedfff6d346f9672a4e27847778f833d` | CC BY 4.0 |
| AVONET (Tobias et al. 2022, *Ecol Lett* 25:581), figshare 16586228 v7 | Bird body mass (every one of the eBird-taxonomy sheet's 10,661 species) | https://ndownloader.figshare.com/files/34480856 → `amniotes/avonet/AVONET_Supplementary_dataset_1.xlsx` (21.5 MB) | `eb645e83dddb40f1654a3e8d721998dbca76eff540231b7b809267c1e96f8d3e` | CC BY 4.0 |
| ReptTraits **1.2** (Oskyrko, Mi, Meiri & Du 2024, *Sci Data* 11:243), figshare 24572683 v4 | Reptile maximum mass and longevity (12,060 species) | https://ndownloader.figshare.com/files/45408133 → `amniotes/repttraits/ReptTraits_v1-2.xlsx` (18.5 MB) | `74eb6fd0e2626c75bdbeacb50a08b1762eee42e2b3cfda4a0f1134b84971718a` | CC BY 4.0 |
| TetraDENSITY **2.5** (Santini et al. 2024, *Glob Ecol Biogeogr* 33:e13929) | Site population densities of terrestrial vertebrates, the reptiles' density data | `https://raw.githubusercontent.com/andrewzamp/TetraDENSITY/cfa9c059009ca5433d863b1a74d67bd1db1c047d/data/TetraDENSITY_v2.5_Database.csv` (commit pinned; the repo now also has 2.6) → `amniotes/tetradensity/` | `3db53165034774f4bf62c1fe39a9e4cc4c9bf4721f132d05969f3966e72ad93a` | CC BY-NC 4.0 |
| GARD **1.7** (Roll et al. 2017, *Nat Ecol Evol* 1:1677; Caetano et al. 2022, *PLoS Biol* 20:e3001544), Zenodo 6499637 | Reptile ranges for 10,914 species: the range polygons (`.shp`, 854,546,856 B, md5 `47785536b2910edd03fac2ece9d1eead` as Zenodo lists it), the attribute table (`binomial`, `group`, `family`, `area`), its index and projection. The reptiles' globe (ToLaD#601, `make globe-amniotes`): each species' cells today on the mammals' grid, below. The `.shp` is ~30 min from Zenodo, so a fresh copy is best fetched with the resumable line below before `make fetch-amniotes` verifies it | `https://zenodo.org/api/records/6499637/files/Gard_1_7_ranges.{shp,dbf,shx,prj,cpg}/content` → `amniotes/gard17/`; the `.shp` resumably: `curl -C - --retry 20 --retry-delay 10 --retry-all-errors -L -o data/raw/amniotes/gard17/Gard_1_7_ranges.shp https://zenodo.org/api/records/6499637/files/Gard_1_7_ranges.shp/content` | .shp `2b795b9a1cc8d07ebce999511efba3020dd1010bfb5b0cb87c2837d61cba4411`, .dbf `463edcf27b1a4a86635171051445e617f67e33e4c006e1f3c20800780c0dbb92`, .shx `07ea1d25fdf86aa28ec4bcdce0940fba5834e5025676bff43cdd847c7676f159`, .prj `a02a27b1d1982c8516d83398e85a3c8b1aef1713c13ef4d84d7bde17430c07c4`, .cpg `3ad3031f5503a4404af825262ee8232cc04d4ea6683d42c5dd0a2f2a27ac9824` | CC0 (Dryad doi:10.5061/dryad.9cnp5hqmb): the derived cells are published (`data/amniotes/ranges.json`) |

### Downloads left to Ita

These sites refuse scripts (Dryad answers 401 from its API and 403 from its web links; BirdLife and IUCN need a request or an account), or the file is over the 20-minute line at the measured rates (Zenodo 0.48 MB/s, data.vertlife.org 1.4 MB/s). Each goes where the amniote steps will look for it; none is in the lock yet: the step that first reads one pins it.

| What | Size | How |
|---|---|---|
| Tonini 2016 full posterior (only for a squamate summary tree; one draw is fetched above) | 1,882,223,234 B, ~22 min | `curl -C - --retry 20 --retry-delay 10 --retry-all-errors -L -o ~/ToLaD/data/raw/amniotes/tonini2016/squam_shl_new_Posterior_9755.1000-10000.trees.zip https://data.vertlife.org/squamatetree/squam_shl_new_Posterior_9755.1000-10000.trees.zip` |
| Thomson, Spinks & Shaffer 2021 turtle MCC (`bd.mcc.median_heights.tre` + `ReadMe.txt`), CC0 | 0.3 MB | Browser: https://datadryad.org/dataset/doi:10.5061/dryad.jh9w0vt8w → `data/raw/amniotes/thomson2021/` |
| Tonini 2016 methods (`Squamata_Tree_Methods_Data.zip`: which tips had DNA), CC0 | 6.5 MB | Browser: https://datadryad.org/dataset/doi:10.5061/dryad.db005 → `data/raw/amniotes/tonini2016/` |
| AVOTREX (Sayol et al. 2024: 610 extinct birds, with placements), CC0 | small | Browser: https://datadryad.org/dataset/doi:10.5061/dryad.zgmsbcckk → `data/raw/amniotes/avotrex/` |
| BirdLife bird range maps (BOTW) | several GB | A data request: datazone.birdlife.org. Non-commercial, no redistribution of the polygons |
| IUCN reptile range maps (optional; GARD maps 84% of our reptiles, below) | n/c | An account: iucnredlist.org → Spatial data download, "Reptiles" |

## The amniote build (ToLaD#539)

`make build-amniotes` (`tolad_pipeline/amniotes.py`) writes `data/amniotes/` in the page's format: the living amniotes, with the mammal build grafted in unchanged as their Mammalia (so every mammal input above is an input here too). Steps 2-5 and 9 of [`research/amniote-sources.md`](../research/amniote-sources.md). It reads, from the amniote inputs above:

| Input | What the build takes from it |
|---|---|
| Open Tree 16.1 Amniota subtree + the OTT 3.7.3 Amniota cut | The sauropsid topology (Mammalia cut out, the extinct tips dropped), ranks, `extinct` flags, synonyms, and the taxon names a "broken" clade gets back |
| AvesData 1.7 + Clements 2025 crosswalk | The bird list (11,167 species, joined to Open Tree by OTT id), their dated tree, and their English names (eBird/Clements v2025) |
| The Reptile Database 2026-10 | The reptile list (12,293 squamates, 365 turtles, 27 crocodilians, 1 tuatara); its order and family place a species no tree has |
| IUCN Red List 2026-1 (above) | The reptiles' English names (ToLaD#592, `amniotes.name_reptiles`, through the mammals' reader `redlist.load_redlist`): by binomial, else by a Red List or Open Tree synonym that renames the same species (genus move, gender ending), never through a lump; 7,622 of the 12,686 (264 turtles, 23 crocodilians, the tuatara, 7,335 squamates). The rest keep their Latin. The birds' and reptiles' Extinct, for the species lost since 1500 (a list species Open Tree lacks too, grafted on its genus: 21 more, ToLaD#600). Every bird's and reptile's Red List category (ToLaD#600, `amniotes.red_list_status`, the mammals' matcher `redlist.match_all`: list name, alt name, Open Tree synonym, the Red List's own synonym, gender ending; never another leaf's name): 10,612 of the 10,990 living birds, 6,362 of 8,024 lizards, 3,445 of 4,248 snakes, 263 of 365 turtles, 23 of 27 crocodilians and the tuatara; the rest Not Evaluated (most never assessed: *Chelodina longicollis*); 177 lost since 1500 Extinct. A living species whose Red List name is a lost taxon (*Chelonoidis niger*, the Floreana tortoise; ours, the Galápagos tortoise, is counted) takes none |
| Title et al. 2024 | The squamates' dates (6,663 of the 12,293 species; the rest join their genus, else their family, by name) |
| Colston et al. 2020, tree 1 | The turtles' and crocodilians' dates (324 of 365; 26 of 27) |
| Callaghan et al. 2021 | Bird counts today, with their 95% intervals (9,508 Clements species: exact names, then OTT synonyms) |
| [`reptile_counts.toml`](reptile_counts.toml) (ToLaD#578) | The reptiles a published number counts (28: 4 sea turtles, 17 crocodilians, the Aldabra and Galápagos giant tortoises, the Komodo dragon, the tuatara, the Anegada iguana, 2 vipers), each from its own source (US Federal Register status reviews, peer-reviewed papers, IUCN Red List assessments read through the pages named in `via`, since the IUCN website refuses scripted reads), with what it counts, its year, grade and a verbatim quote. Used as the source gives it (mature individuals, adult females), never converted; every other reptile's count unknown (no reptile model). Hand-curated: a full harvest of the Red List's "number of mature individuals" needs an IUCN API token or the account-only bulk export |
| [`reptile_counts_redlist.toml`](reptile_counts_redlist.toml) (ToLaD#623) | IUCN 2026, *The IUCN Red List of Threatened Species*: each reptile's number of mature individuals in its assessment (`PopulationSize.range`), from the search download for Reptilia Ita requested on 2026-12-01 under IUCN's Terms and Conditions of Use (non-commercial), in `data/raw/redlist/search-2026-12-01-reptilia/` (`SOURCE.txt`; not fetched by the build, not in the lock: IUCN gives it only to an account, by request; never copied, only each species' figure, year and citation are committed). 160 of its 10,371 species have the field: 146 give a count, 14 are held out (12 Extinct, 2 Least Concern figures that are the Red List's own thresholds). Written by `make reptile-counts-redlist` (`tolad_pipeline/rlcounts.py`, the rules in its docstring), joined to our species by the reptiles' Red List name matching (`amniotes.red_list_names`); a #578 row that is a Red List assessment read through a summary gives way to the assessment's own figure, one from a study of the species stays (`reptcounts.join`). Cited per species: its assessors, year, DOI and Red List page |

**Backbone ages:** Kumar, S., Suleski, M., Craig, J.M. et al. (2022). TimeTree 5: an expanded resource for species divergence times. *Molecular Biology and Evolution* 39: msac174, doi:10.1093/molbev/msac174. Five pairwise medians with their intervals, cited one by one in `pipeline/amniotes.toml` (`[[dated_clade]]`): Amniota 318.8 Ma (316.7-321.0), Sauria 280.7 (276.6-284.8), Archelosauria 256.8 (249.0-264.7), Archosauria 243.3 (239.6-247.0), Lepidosauria 245.0 (236.6-253.4). Five cited numbers, not a copy of its data.

**Assumed:** no source gives a bird or reptile generation length yet, so a bird's or reptile's births use G = 7 yr (`amniotes.ASSUMED_GEN_YR`, the page's own fallback), said in every such row's method. Step 7 replaces it (Bird et al. 2020 for birds; a mass-based estimate from ReptTraits for reptiles).

## The reptiles' globe (ToLaD#601)

`make globe-amniotes` (`tolad_pipeline/globe.py --tree amniotes`) writes `data/amniotes/ranges.json`: each reptile's
cells today on the mammals' grid, from **GARD 1.7** (Roll, U. et al. 2017. The global distribution of tetrapods reveals
a need for targeted reptile conservation. *Nature Ecology & Evolution* 1: 1677-1682, doi:10.1038/s41559-017-0332-2;
Caetano, G.H.O. et al. 2022. Automated assessment reveals that the extinction risk of reptiles is widely underestimated
across space and phylogeny. *PLoS Biology* 20: e3001544; data Zenodo 6499637, CC0). The page draws them on the card's
globe, green, credited "Range today · GARD 1.7".

- **Cells:** PHYLACINE's grid and PHYLACINE's own rule, "a cell was considered as occupied if any part of the cell was
  overlapping with the range polygon" (PHYLACINE 1.2 metadata): a cell is in when its box (WGS 84, the Behrmann rows'
  geodetic edges, as ToLaD#594) and one of the species' polygons share area; a polygon that only touches the cell's
  edge does not put it in (in GARD that leaves out 8 cells of 828,249). A polygon GARD has invalid (449 species;
  the largest, a ring touching itself) is made valid alone (shapely `make_valid`) before it is tested.
- **Today only:** GARD maps where a reptile lives now. Nobody has mapped where reptiles would live without people,
  so each range is `[current]` (FORMAT.md, "The globe's range cells") and nothing is drawn as lost.
- **Names:** our reptiles are the Reptile Database 2026-10's (12,686). A species takes the GARD map of its own name
  (10,188); else, by ToLaD#592's rule (`amniotes.name_reptiles`), the one GARD map its established synonyms give, when
  that name renames the same species (the epithet's stem the same: a Latin ending, a genus move) and is no species of
  ours: the same name with another Latin ending (58), the Reptile Database's own former genus (its `change`
  column, "new genus (was: …)": 106), Open Tree 3.7.3's synonyms (64), the Red List 2026-1's (199). A GARD
  map two of ours would take (a lump) goes to neither (none in GARD 1.7). No hand map. 10,615 (84%) of the 12,686 have a range;
  2,071 have none: the sea turtles and nearly every sea snake (GARD maps land reptiles; 2 of the ~70 sea snakes),
  and species described or split since GARD's taxonomy (a split species does not borrow its parent's map, as a mammal
  does, ToLaD#486). 299 GARD maps no species of ours takes: species the Reptile Database now
  lumps into one of ours under another epithet (the thirteen Galápagos tortoises GARD keeps apart from its *Chelonoidis niger*,
  which ours takes and which spans the archipelago), so not the same species by the rule above, and two extinct Malagasy giant
  tortoises (*Aldabrachelys abrupta*, *A. grandidieri*). Each match by a synonym, and the counts, are in
  `data/build/globe_amniotes.json`.

## Manual overrides

Every hand-made change to what the sources say is in [`overrides.toml`](overrides.toml): versioned, one entry per change, each with a reason and a citation. The build fails if an entry stops matching anything, and lists what it applied in `stats.json` → `overrides`. Current entries:

- **Excluded:** `Tikitherium copei`. PBDB dates it to the Carnian (~230 Ma), but the single molar was re-described as a Neogene shrew: Averianov & Voyta 2024, *J. Mammal. Evol.* 31(1), doi:10.1007/s10914-024-09703-w.
- **Dates:** *Mammuthus subplanifrons* 6.2–3.75 Ma (PBDB's window midpoint gave 13.3 Ma; Sanders 2023), *M. meridionalis* from 2.6 Ma (Lister et al. 2005), *M. primigenius* from 0.6 Ma (Lister 2022), *M. lamarmorae* 0.3–0.04 Ma (Palombo et al. 2024). *Mammuthus* now starts at 6.4 Ma.
- **Hominins (ToLaD#275):** 23 first/last appearances from the literature in place of PBDB's wide windows (e.g. *Homo erectus* 2.0 Ma–108 ka, Rizal et al. 2020, *Nature* 577:381; Neanderthals 430–40 ka, Arsuaga et al. 2014 and Higham et al. 2014; *Sahelanthropus* 7.2–6.8 Ma, Lebatard et al. 2008; the rest as tabulated in Wood & Boyle 2016, *Am. J. Phys. Anthropol.* 159 S61:37–78, with the primary paper per entry). 22 `[[dated_fossil]]` entries hang them on the human lineage at their first appearance (grade-honest: their relationships are argued over), Neanderthals at their genomic split from us (550–765 ka, Prüfer et al. 2014, *Nature* 505:43). A [[date]] also stands in for occurrences PBDB lacks (*H. naledi*, Dirks et al. 2017; *Kenyanthropus platyops*, Leakey et al. 2001). Denisovans have no species record in PBDB or Open Tree here (Upham's `Homo_denisova` tip matches no leaf).
- **Placements:** Stagodontidae, Pediomyidae, *Kokopellia* and *Asiatherium* are Cretaceous metatherians outside crown Marsupialia (Williamson, Brusatte & Wilson 2014, *ZooKeys* 465:1–76). OTT and the PBDB graft put them under Didelphimorphia, which dragged the order back to 98 Ma. They now sit on the stem of Metatheria.

## PHYLACINE's map notes, classed by hand (ToLaD#507)

[`phylacine_notes.csv`](phylacine_notes.csv) has one row for each of the 1,069 PHYLACINE 1.2.1 species whose current and present-natural cells differ. Its source is PHYLACINE's own note on each change: Faurby et al. 2018, *Ecology* 99:2626, `Data/Ranges/Spatial_metadata.csv` in the range-map zip above, columns `Modification`, `Motivation`, `Certainty.Level`. The 400 distinct note texts were read one by one, and each species got a class from what its note says:

- `people`: the change is people's doing by the note's own reasoning, or the note sits in PHYLACINE's human-impact codes 1–5 (historic range, introductions, disjunct ranges, whole islands, suitable areas next to a known decline) and says nothing else;
- `taxonomy`: range split, reassigned or lumped between species;
- `mapping`: records deleted as errors, misidentifications or rare migrants;
- `placeholder`: no real range is known, so the note sets one (a town near the type locality, a borrowed range, fossil-site estimates for extinct species);
- `unclear`: none so far.

Columns: `binomial`, `iucn` (PHYLACINE's status), `cells_cur`, `cells_nat`, `class`, `why` (ours), `phylacine_note` (the note's own key phrase, verbatim), `partner` (the other species the note moves land to or from, as the note names it; empty for none).

**Today's map (ToLaD#507).** For a living species classed `taxonomy` or `mapping`, today's count (density × range × occupancy) stands on the map the note corrects, worked out cell by cell from the rasters (`ranges.today_maps`): its present-natural map where that is its current map with land moved to or from its `partner` (every lost cell in the partner's present-natural map, every gained cell in the partner's current map) or with the deleted records taken off; for the partner, its current map minus the cells the note gives away. A note that also adds PHYLACINE's own expansion or historic range, or that names no mapped partner, leaves the species as it is. `stats.json` → `phylacine_ranges.today_maps` lists each one, with the reason. A species whose area comes from PanTHERIA, or whose count is a census, keeps it.

For an extant species classed `taxonomy`, `mapping` or `placeholder`, the build (`model.natural_level`) takes today's count as the natural level. No range-loss trend comes from the map difference, and no level is fitted to a placeholder area. Extinct species are not changed: their present-natural maps are what their counts stand on. `stats.json` → `natural_baseline.phylacine_note_today` lists the leaves this applies to. A test checks that the file still matches PHYLACINE's metadata row for row.

## When each range was lost (ToLaD#507)

[`range_loss_dates.csv`](range_loss_dates.csv) is this directory's copy of `research/range-loss-dates.csv` (ToLaD#515,
commit d24d17b; ToLaD#594 added IUCN 2026's codes), columns `binomial, basis, earliest_year, latest_year, source,
citation, confidence, dated_share`: the
682 living species drawn falling since 1500, each with what dates its loss and the citation. How each was classed is
in `research/range-loss-dates.md`; rebuild it there, then copy the columns here. `tolad_pipeline/lossdates.py` reads
it and gives each species one basis (`later`, `dated`, `prehistoric`, `bound`, `undated`; FORMAT.md, "Loss dates"):
a documented start later than 1500 moves the start of the range-loss trend to it, and the lost cells the evidence
dates before 1500 (`lossdates.PREHISTORIC`, by place) are left out of the level held to 1500. Every year is the
source's; nothing is modelled.

**IUCN 2026 range maps and country records (ToLaD#594).** IUCN 2026, *The IUCN Red List of Threatened Species*:
the mammals' spatial data (`spatial_data.gpkg`, every range polygon with its presence code) and their assessment
tables (`assessments.csv`, `countries.csv`, `synonyms.csv`), a search download Ita requested on 2026-11-17 under
IUCN's Terms and Conditions of Use (non-commercial), in `data/raw/redlist/search-2026-11-17/` (`SOURCE.txt`; not
fetched by the build, not in the lock: IUCN gives it only to an account, by request). Read only by
`research/range-loss-dates/iucn_codes.py`: the lost cells a polygon coded Possibly Extinct (4) or Extinct (5)
covers, on PHYLACINE's grid, date the loss to after 1500, by the year of the species' assessment. IUCN's terms forbid
redistributing the range data, so only per-species figures are committed (the CSV's `iucn_*` columns, and the
`dated` basis and "IUCN 2026" citation they give 8 more species and 66 of PHYLACINE's 78); no polygon and no cell
list drawn from them.

## Field densities (ToLaD#507)

`overrides.toml [[density]]` replaces COMBINE's density of a living species with one measured in the field, cited:
the study's overall density, else the mean of its sites where the species was found. Of the four night monkeys
split from *Aotus lemurinus*, to which COMBINE gives one copied 1.5/km², three have one (*A. zonalis*, *A. lemurinus*,
*A. brumbacki*); *A. griseimembra* keeps COMBINE's: its only figure is an unnamed census its reporter calls unusually
high (the comment in `overrides.toml` says why).

## Stem fossils (automatic)

Taxonomy often files a fossil inside a crown group that it predates. The dating rule "a parent is at least as old as its oldest child" then drags the crown node and every extant lineage under it back to the fossil's age. Examples are Cretaceous "didelphimorphs", Paleocene "carnivorans", Eocene equids and the Cretaceous "soricid" *Cretasorex*. These old crowns then soaked up deep-time ghost lineages.

Now a fossil-only subtree older than the upper end of the Upham 95% HPD of an enclosing crown node counts as a stem member. It moves next to that crown, inside a new node that carries the taxon's name (the total group). The crown keeps its molecular age and is renamed "*name* (crown)". This is a rule, not an override. The 2026-10-09 build moves 782 fossil subtrees into 115 total groups, listed in `stats.json` → `stem_rehoming`. Crown nodes not calibrated by Upham can still be raised by fossils.

## Counts calibration

Wild standing populations come from, in order of preference:
1. a global population report from an IUCN assessment, as compiled by Greenspoon et al. 2023 (479 species)
2. Greenspoon's per-species model estimate (≈4,350 land species)
3. density × range × occupancy *k*. *k* is fitted per order group (the nine orders Greenspoon report, plus "Other") as a function of body mass, on the species that have 1 or 2. Marine species use a mass + order fit on the marine census species.

Dogs (1e9) and cats (6e8) come from Greenspoon's pets table and get alive grade C. FAOSTAT livestock stays at grade B. Both are added on top of the wild lineage. Domestic forms with no wild population of their own (cattle, sheep, horse, donkey, dromedary, water buffalo, cat) keep their modelled wild ancestor only up to domestication.

Wild land individuals come to 8.4e10 (Greenspoon: 8.8e10). Land biomass is 34 Mt, inside Greenspoon's 13–38 Mt CI but above their 20 Mt median, because census species use PHYLACINE adult masses. Details are in `stats.json` → `occupancy_calibration`.

Before and after, wild alive (v0 = the previous pipeline on the same raw snapshot):

| Species | v0 | now | Published | Source of published figure |
|---|---|---|---|---|
| Wolf *Canis lupus* | 2.1e4 | 2.2e5 (+1e9 dogs) | 2.2e5 | IUCN (via Greenspoon) |
| Red fox *Vulpes vulpes* | 1.1e6 | 3.1e6 | 3.1e6 | Greenspoon model (no census) |
| African bush elephant *Loxodonta africana* | 3.8e4 | 4.4e5 | 4.4e5 | IUCN |
| House mouse *Mus musculus* | 1.1e8 | 7.0e8 | 7.0e8 (commensal guess 1e9) | Greenspoon model / guess |
| Brown rat *Rattus norvegicus* | 1.7e6 | 9.5e7 | 9.5e7 (commensal guess 1e9) | Greenspoon model / guess |
| White-tailed deer *Odocoileus virginianus* | 1.2e6 | 4.5e7 | 4.5e7 | IUCN |
| Chimpanzee *Pan troglodytes* | 4.8e4 | 4.0e5 | 4.0e5 | IUCN |
| Western gorilla *Gorilla gorilla* | 1.2e4 | 3.2e5 | 3.2e5 | IUCN |
| Blue whale *Balaenoptera musculus* | 5.2e2 | 2.8e4 | 2.8e4 | IUCN |
| Harbour seal *Phoca vitulina* | 4.4e6 | 9.4e5 | 9.4e5 | IUCN |
| Little brown bat *Myotis lucifugus* | 4.2e7 | 1.2e8 | 1.2e8 | Greenspoon model |
| Mexican free-tailed bat *Tadarida brasiliensis* | 2.5e8 | 1.3e8 | 1.3e8 | Greenspoon model |
| Eastern grey kangaroo *Macropus giganteus* | 1.1e6 | 2.2e7 | 2.2e7 | IUCN |
| Wild boar *Sus scrofa* (wild part) | 3e6 | 2.3e7 (+9.6e8 pigs) | 2.3e7 | Greenspoon model |
| Brown bear *Ursus arctos* | 1.0e5 | 2.2e5 | 2.2e5 | IUCN |
| Raccoon *Procyon lotor* | 2.8e7 | 4.0e7 | 4.0e7 | IUCN |

For census species, `stats.json` → `calibration_check` also shows what the occupancy model alone would give. For the wolf that is 2.7e4, so the per-species model error is still about 1 dex. That is why census figures take priority.

## Ghost lineages

The ghost share of Mammalia's ever-lived count is about 95%. The computation is sound: an extant species' band only reaches back to its split from its sister, a few Myr, and PBDB samples only a small fraction of fossil species. By era, the share is about 7% in the last 2.6 Myr, 77% in the Neogene, 99% in the Paleogene and 100% before 66 Ma (`stats.json` → `ghost_lineages.by_era`). Ghosts are kept separate in `GHST`.

They are allocated by crown membership. At time t, the deficit is split over the reconstructed lineages crossing t, weighted by the present-day wild births of each lineage's extant descendants. It is credited to the clade in whose crown that lineage runs. So:
- a crown order collects ghosts only after its own crown split
- deep-time ghosts go to Mammalia, Theria and Placentalia-level nodes
- relict lineages and stem fossils do not soak them up

The old allocation, by lineage rate over any covering band, let old-looking orders such as Didelphimorphia, Macroscelidea and Monotremata outrank Rodentia.

Mammalia's ever-lived total is 8.5e18 (95% range 1e17–1e21). That is just under 02's 1e19 lower bound. 02 assumed about 3e11 wild mammals alive; the Greenspoon-calibrated count is 8.5e10, and T_eff × wild births scales with it.

## Known quirks

- PBDB API responses start with a volatile `"elapsed_time"` field. The fetcher rewrites it to 0 before hashing, so the pinned checksum covers the records only. The lock was re-pinned on 2026-10-09: same records, byte length −4.
- PBDB species with no occurrences or no first/last appearance are skipped. So are names that are not plain binomials (`cf.`, subgenera in the name, and so on).
- Infraspecific Open Tree tips are folded into their species, e.g. *Canis lupus familiaris* → *Canis lupus*. Tips that are not species are dropped.
- Where the synthesis tree does not resolve a family as a node (a "broken" taxon such as Hominidae), the family is placed at the MRCA of the species Upham assigns to it, if that MRCA is tight.
- A living Open Tree tip that no extant-species list recognises (Upham, PHYLACINE, the IUCN Red List 2026-1 by name, synonym or spelling variant, Greenspoon's census and model tables, the domestic tables) is dropped (ToLaD#116): such tips are subspecies (*Felis affinis*), stale spellings (*Puma yaguarondi*), synonyms (*Lynx vulgaris*) and unflagged fossils, whose individuals the recognised species already counts. Where a recognised leaf knows the name as a synonym, the name is kept as that leaf's alt name. A fossil PBDB knows comes back as a graft. See `stats.json` → `unrecognised_tips`.
- A leaf the Red List 2026-1 assesses EX is extinct even where PHYLACINE 1.2 (Red List 2016-3) still has it living (ToLaD#105). No extinct leaf reaches the present: one that is EX in the Red List or PHYLACINE (ended after 1500 CE) ends no later than 100 years ago, any other no later than 1500 CE, the start of the Red List's EX window, however young its last PBDB record.
- The domestic forms whose wild ancestor is another leaf (llama, alpaca, zebu, domestic yak, Bactrian camel) have no wild population today (ToLaD#135): their wild lineage runs to domestication only and, as FAOSTAT has no item for any of them, they carry no domestic stock (`anchors.DOMESTIC_FORM_NO_STOCK`).
- The living species described or split since Upham's taxonomy (~2017) come from MDD v2.5 (ToLaD#278, `mdd.py`). An Open Tree tip MDD accepts as a living species is recognised (not dropped by #116). Each living MDD species is matched to our living leaves by its name, then by its own synonyms (its nominal names in its genus, original combination, MSW3/CMW names, the name the Red List assessed it under), then by our OTT/PHYLACINE synonyms; a leaf is claimed once, and never through another MDD species' accepted name, so a split's daughter does not take the parent's leaf. Each living wild MDD species left over is grafted on its genus: under the common ancestor of the leaves its MDD genus-mates matched; with one genus-mate, under a new split above that leaf (dated by interpolation); with none, in a new genus node under its family-mates (else order-mates). It carries its MDD English name (when the Red List has none) and its Red List status from the 2026-1 list. Its count: a census or Greenspoon estimate by name if there is one; else the occupancy model if it has a range of its own (PanTHERIA or PHYLACINE); else the median today's count of the other species of its MDD genus (else family, else order), grade D, error the taxon's spread (min 0.5 dex); for a species MDD lists CR or EW, at most 250 (IUCN CR criterion C), error 1 dex; listed in `stats.json` → `mdd.genus_median_estimates`. An Open Tree tip only MDD knows by name is counted the same way. A synonym alone does not keep a tip (one MDD species has many). Our living leaves MDD does not recognise are listed (not changed) in `stats.json` → `mdd.ours_not_in_mdd`.

## License of the built dataset

The files in `data/mammals/` are **CC BY 4.0**. Attribute Open Tree of Life (CC0), Upham et al. 2019 (CC0), PHYLACINE (CC0), COMBINE (CC BY 4.0), PanTHERIA, the Paleobiology Database (CC BY 4.0), FAOSTAT (CC BY 4.0), Greenspoon et al. 2023 (CC BY 4.0), the IUCN Red List 2026-1 via GBIF (CC BY 4.0), the Mammal Diversity Database v2.5 (CC BY 4.0), UN WPP 2024 (CC BY 3.0 IGO) and PRB.
