/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/care_pool.json`.
 */
export type CarePool = {
  "address": "4djmQv592wKWandFK9RVigg43yo8h1MBQn3dTMPDdo2A",
  "metadata": {
    "name": "carePool",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Fallon sponsored care wallet: capped, clinic-quote-verified agent payments (Dev3pack 2026)"
  },
  "instructions": [
    {
      "name": "createSponsor",
      "discriminator": [
        13,
        118,
        139,
        130,
        225,
        182,
        191,
        42
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "name",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "intermediary",
          "type": "pubkey"
        },
        {
          "name": "fundingMode",
          "type": "u8"
        },
        {
          "name": "policy",
          "type": {
            "defined": {
              "name": "sponsorPolicy"
            }
          }
        }
      ]
    },
    {
      "name": "enroll",
      "docs": [
        "The intermediary vouches for a Care Key (it co-signs; a relayer pays fees). The sponsor",
        "never learns who the woman is."
      ],
      "discriminator": [
        58,
        12,
        36,
        3,
        142,
        28,
        1,
        43
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "intermediary",
          "signer": true,
          "relations": [
            "sponsor"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          }
        },
        {
          "name": "enrollment",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  110,
                  114,
                  111,
                  108,
                  108,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "arg",
                "path": "careKey"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "careKey",
          "type": "pubkey"
        },
        {
          "name": "expiresAt",
          "type": "i64"
        }
      ]
    },
    {
      "name": "fund",
      "docs": [
        "Vault mode: anyone may top up the sponsor's pre-funded vault."
      ],
      "discriminator": [
        218,
        188,
        111,
        221,
        152,
        113,
        174,
        7
      ],
      "accounts": [
        {
          "name": "funder",
          "signer": true
        },
        {
          "name": "funderAta",
          "writable": true
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initialize",
      "discriminator": [
        175,
        175,
        109,
        31,
        13,
        152,
        155,
        237
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  105,
                  110,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "agent",
          "type": "pubkey"
        },
        {
          "name": "feeTreasury",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "mintTestUsdc",
      "docs": [
        "Devnet-only test USDC faucet (program-PDA mint; no real value)."
      ],
      "discriminator": [
        118,
        144,
        78,
        118,
        155,
        214,
        185,
        186
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "recipient"
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  105,
                  110,
                  116
                ]
              }
            ]
          },
          "relations": [
            "config"
          ]
        },
        {
          "name": "recipientAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "recipient"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "pauseClinic",
      "docs": [
        "Audit agent (or sponsor) stops payments to a clinic. Moves no money; only the sponsor can re-activate."
      ],
      "discriminator": [
        223,
        168,
        92,
        232,
        205,
        249,
        67,
        15
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "sponsor",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          }
        },
        {
          "name": "clinic",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  105,
                  110,
                  105,
                  99
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "clinic.quoteKey",
                "account": "clinic"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "reason",
          "type": "u8"
        }
      ]
    },
    {
      "name": "payClinic",
      "discriminator": [
        167,
        128,
        112,
        121,
        104,
        171,
        61,
        31
      ],
      "accounts": [
        {
          "name": "agent",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "agentPolicy",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116,
                  95,
                  112,
                  111,
                  108,
                  105,
                  99,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "enrollment",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  110,
                  114,
                  111,
                  108,
                  108,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "enrollment.careKey",
                "account": "enrollment"
              }
            ]
          }
        },
        {
          "name": "clinic",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  105,
                  110,
                  105,
                  99
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "clinic.quoteKey",
                "account": "clinic"
              }
            ]
          }
        },
        {
          "name": "clinicAta",
          "writable": true
        },
        {
          "name": "feeAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "config.feeTreasury",
                "account": "config"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "reservation",
          "docs": [
            "Present when the quote was reserved ahead (approval path); consumed and closed here."
          ],
          "writable": true,
          "optional": true
        },
        {
          "name": "quarterVisits",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  105,
                  115,
                  105,
                  116,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "enrollment"
              },
              {
                "kind": "arg",
                "path": "a.quarterId"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "instructions",
          "address": "Sysvar1nstructions1111111111111111111111111"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "a",
          "type": {
            "defined": {
              "name": "payArgs"
            }
          }
        }
      ]
    },
    {
      "name": "registerClinic",
      "discriminator": [
        52,
        211,
        197,
        147,
        96,
        246,
        11,
        193
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "sponsor"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "clinic",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  105,
                  110,
                  105,
                  99
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "arg",
                "path": "quoteKey"
              }
            ]
          }
        },
        {
          "name": "payout"
        },
        {
          "name": "payeeAta",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "payout"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "quoteKey",
          "type": "pubkey"
        },
        {
          "name": "name",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "services",
          "type": "u8"
        },
        {
          "name": "verifiedUntil",
          "type": "i64"
        },
        {
          "name": "verificationRef",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "releaseReservation",
      "docs": [
        "Frees a reservation: anyone after the quote expires; before that, the agent (she declined)",
        "or her Care Key. Rent goes back to the agent that paid it."
      ],
      "discriminator": [
        57,
        15,
        101,
        135,
        113,
        21,
        168,
        247
      ],
      "accounts": [
        {
          "name": "releaser",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          },
          "relations": [
            "reservation"
          ]
        },
        {
          "name": "enrollment",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  110,
                  114,
                  111,
                  108,
                  108,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "enrollment.careKey",
                "account": "enrollment"
              }
            ]
          },
          "relations": [
            "reservation"
          ]
        },
        {
          "name": "reservation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "enrollment"
              },
              {
                "kind": "account",
                "path": "reservation.nonce",
                "account": "reservation"
              }
            ]
          }
        },
        {
          "name": "rentReceiver",
          "writable": true
        },
        {
          "name": "agentPolicy",
          "docs": [
            "Policy wallet, to free the category hold (optional for sponsors without an agent policy)."
          ],
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116,
                  95,
                  112,
                  111,
                  108,
                  105,
                  99,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "reserveQuote",
      "docs": [
        "The agent accepts a clinic-signed quote: same checks as `pay_clinic` (quote signature, nonce,",
        "caps, clinic, pool not paused) and holds `amount` in the vault until paid, declined or expired."
      ],
      "discriminator": [
        154,
        108,
        232,
        185,
        144,
        233,
        113,
        105
      ],
      "accounts": [
        {
          "name": "agent",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          }
        },
        {
          "name": "vault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "agentPolicy",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116,
                  95,
                  112,
                  111,
                  108,
                  105,
                  99,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "enrollment",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  110,
                  114,
                  111,
                  108,
                  108,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "enrollment.careKey",
                "account": "enrollment"
              }
            ]
          },
          "relations": [
            "quarterVisits"
          ]
        },
        {
          "name": "clinic",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  105,
                  110,
                  105,
                  99
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "clinic.quoteKey",
                "account": "clinic"
              }
            ]
          }
        },
        {
          "name": "quarterVisits",
          "docs": [
            "Her visits counter for this quarter, if it exists yet (lets reserve refuse early)."
          ],
          "optional": true
        },
        {
          "name": "reservation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "enrollment"
              },
              {
                "kind": "arg",
                "path": "a.nonce"
              }
            ]
          }
        },
        {
          "name": "instructions",
          "address": "Sysvar1nstructions1111111111111111111111111"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "a",
          "type": {
            "defined": {
              "name": "reserveArgs"
            }
          }
        }
      ]
    },
    {
      "name": "revokeEnrollment",
      "docs": [
        "Terminal. Signed by her Care Key, the sponsor authority, or the intermediary."
      ],
      "discriminator": [
        153,
        110,
        55,
        247,
        206,
        50,
        202,
        244
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          }
        },
        {
          "name": "enrollment",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  110,
                  114,
                  111,
                  108,
                  108,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "enrollment.careKey",
                "account": "enrollment"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "setAgent",
      "discriminator": [
        154,
        74,
        121,
        91,
        137,
        19,
        101,
        166
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "agent",
          "type": "pubkey"
        },
        {
          "name": "feeTreasury",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setAgentPolicy",
      "docs": [
        "Policy wallet: the sponsor sets the agent's on-chain limits (create or update)."
      ],
      "discriminator": [
        138,
        209,
        250,
        191,
        75,
        33,
        132,
        162
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "sponsor"
          ]
        },
        {
          "name": "sponsor",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "agentPolicy",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116,
                  95,
                  112,
                  111,
                  108,
                  105,
                  99,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "perVisitCap",
          "type": "u64"
        },
        {
          "name": "dailyCap",
          "type": "u64"
        },
        {
          "name": "autoPayMax",
          "type": "u64"
        },
        {
          "name": "categories",
          "type": "u8"
        },
        {
          "name": "allowlist",
          "type": {
            "vec": "pubkey"
          }
        }
      ]
    },
    {
      "name": "setCareLimits",
      "docs": [
        "Care limits on the policy wallet: visits per member per quarter and per-category budgets.",
        "Grows a v1 AgentPolicy in place (the sponsor authority pays the extra rent) and keeps",
        "spent/reserved counters. A budget may not be set below what is already spent + held."
      ],
      "discriminator": [
        18,
        69,
        198,
        248,
        252,
        144,
        7,
        174
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true,
          "relations": [
            "sponsor"
          ]
        },
        {
          "name": "sponsor",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "agentPolicy",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  97,
                  103,
                  101,
                  110,
                  116,
                  95,
                  112,
                  111,
                  108,
                  105,
                  99,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "maxVisitsPerQuarter",
          "type": "u16"
        },
        {
          "name": "categoryBudget",
          "type": {
            "array": [
              "u64",
              3
            ]
          }
        }
      ]
    },
    {
      "name": "setClinicActive",
      "discriminator": [
        229,
        102,
        80,
        159,
        142,
        251,
        200,
        30
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "sponsor"
          ]
        },
        {
          "name": "sponsor",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        },
        {
          "name": "clinic",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  108,
                  105,
                  110,
                  105,
                  99
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "clinic.quoteKey",
                "account": "clinic"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "active",
          "type": "bool"
        }
      ]
    },
    {
      "name": "setPaused",
      "discriminator": [
        91,
        60,
        125,
        192,
        176,
        225,
        166,
        218
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "sponsor"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "paused",
          "type": "bool"
        }
      ]
    },
    {
      "name": "setPolicy",
      "docs": [
        "Her Care Key co-signs her own spending policy (no SOL needed; relayer pays).",
        "The first call activates the enrolment; `policy_nonce` must strictly increase."
      ],
      "discriminator": [
        40,
        133,
        12,
        157,
        235,
        202,
        2,
        132
      ],
      "accounts": [
        {
          "name": "careKey",
          "signer": true,
          "relations": [
            "enrollment"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "sponsor.authority",
                "account": "sponsor"
              }
            ]
          }
        },
        {
          "name": "enrollment",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  110,
                  114,
                  111,
                  108,
                  108,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "sponsor"
              },
              {
                "kind": "account",
                "path": "careKey"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "p",
          "type": {
            "defined": {
              "name": "carePolicy"
            }
          }
        }
      ]
    },
    {
      "name": "updateSponsor",
      "discriminator": [
        161,
        38,
        99,
        115,
        88,
        92,
        98,
        97
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "sponsor"
          ]
        },
        {
          "name": "sponsor",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  112,
                  111,
                  110,
                  115,
                  111,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "authority"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "intermediary",
          "type": "pubkey"
        },
        {
          "name": "fundingMode",
          "type": "u8"
        },
        {
          "name": "policy",
          "type": {
            "defined": {
              "name": "sponsorPolicy"
            }
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "agentPolicy",
      "discriminator": [
        148,
        193,
        218,
        129,
        21,
        96,
        195,
        77
      ]
    },
    {
      "name": "clinic",
      "discriminator": [
        104,
        110,
        188,
        224,
        65,
        107,
        239,
        68
      ]
    },
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "enrollment",
      "discriminator": [
        249,
        210,
        64,
        145,
        197,
        241,
        57,
        51
      ]
    },
    {
      "name": "quarterVisits",
      "discriminator": [
        67,
        148,
        179,
        124,
        190,
        143,
        116,
        247
      ]
    },
    {
      "name": "reservation",
      "discriminator": [
        188,
        235,
        0,
        111,
        208,
        253,
        247,
        212
      ]
    },
    {
      "name": "sponsor",
      "discriminator": [
        19,
        128,
        115,
        109,
        118,
        109,
        66,
        213
      ]
    }
  ],
  "events": [
    {
      "name": "agentPolicySet",
      "discriminator": [
        217,
        120,
        246,
        105,
        17,
        108,
        112,
        126
      ]
    },
    {
      "name": "careLimitsSet",
      "discriminator": [
        155,
        191,
        152,
        83,
        174,
        27,
        98,
        241
      ]
    },
    {
      "name": "clinicPaused",
      "discriminator": [
        174,
        1,
        38,
        4,
        182,
        108,
        124,
        68
      ]
    },
    {
      "name": "clinicUpdated",
      "discriminator": [
        142,
        55,
        231,
        230,
        101,
        119,
        112,
        194
      ]
    },
    {
      "name": "enrolled",
      "discriminator": [
        129,
        156,
        102,
        214,
        94,
        196,
        220,
        127
      ]
    },
    {
      "name": "enrollmentRevoked",
      "discriminator": [
        151,
        245,
        195,
        194,
        152,
        168,
        223,
        101
      ]
    },
    {
      "name": "paymentReceipt",
      "discriminator": [
        251,
        43,
        223,
        23,
        210,
        4,
        32,
        187
      ]
    },
    {
      "name": "policySet",
      "discriminator": [
        126,
        246,
        69,
        48,
        9,
        240,
        226,
        52
      ]
    },
    {
      "name": "poolFunded",
      "discriminator": [
        164,
        221,
        242,
        68,
        164,
        64,
        24,
        214
      ]
    },
    {
      "name": "poolPaused",
      "discriminator": [
        228,
        218,
        62,
        53,
        29,
        211,
        159,
        236
      ]
    },
    {
      "name": "quoteReserved",
      "discriminator": [
        238,
        183,
        193,
        80,
        185,
        175,
        0,
        189
      ]
    },
    {
      "name": "reservationReleased",
      "discriminator": [
        5,
        1,
        49,
        16,
        180,
        43,
        183,
        198
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notAgent",
      "msg": "Only the configured Care Navigator agent may call this"
    },
    {
      "code": 6001,
      "name": "unauthorized",
      "msg": "Not authorised"
    },
    {
      "code": 6002,
      "name": "zeroAmount",
      "msg": "Amount must be greater than zero"
    },
    {
      "code": 6003,
      "name": "faucetLimit",
      "msg": "Test faucet amount too large"
    },
    {
      "code": 6004,
      "name": "invalidPolicy",
      "msg": "Invalid policy values"
    },
    {
      "code": 6005,
      "name": "feeTooHigh",
      "msg": "Platform fee above the 5% hard cap"
    },
    {
      "code": 6006,
      "name": "paused",
      "msg": "Sponsor pool is paused"
    },
    {
      "code": 6007,
      "name": "notActive",
      "msg": "Enrollment not active (no policy signed yet)"
    },
    {
      "code": 6008,
      "name": "revoked",
      "msg": "Enrollment revoked"
    },
    {
      "code": 6009,
      "name": "agentNotConsented",
      "msg": "She has not consented to agent payments"
    },
    {
      "code": 6010,
      "name": "enrollmentExpired",
      "msg": "Enrollment expired"
    },
    {
      "code": 6011,
      "name": "stalePolicy",
      "msg": "Policy nonce must increase"
    },
    {
      "code": 6012,
      "name": "capsAboveSponsorPolicy",
      "msg": "Caps exceed the sponsor policy"
    },
    {
      "code": 6013,
      "name": "clinicInactive",
      "msg": "Clinic is revoked or inactive"
    },
    {
      "code": 6014,
      "name": "attestationInvalid",
      "msg": "Clinic verification expired"
    },
    {
      "code": 6015,
      "name": "clinicSponsorMismatch",
      "msg": "Clinic does not belong to this sponsor"
    },
    {
      "code": 6016,
      "name": "serviceNotCovered",
      "msg": "Service not offered by clinic or not covered by sponsor"
    },
    {
      "code": 6017,
      "name": "overVisitCap",
      "msg": "Payment exceeds the per-visit cap"
    },
    {
      "code": 6018,
      "name": "overPeriodCap",
      "msg": "Payment exceeds the remaining cap for this period"
    },
    {
      "code": 6019,
      "name": "visitLimit",
      "msg": "Visit limit for this period reached"
    },
    {
      "code": 6020,
      "name": "approvalRequired",
      "msg": "Approval from her Care Key required (first payment, or above her auto-pay threshold)"
    },
    {
      "code": 6021,
      "name": "badQuoteSig",
      "msg": "No valid clinic signature over this quote"
    },
    {
      "code": 6022,
      "name": "badApprovalSig",
      "msg": "Approval signature missing, wrong or expired"
    },
    {
      "code": 6023,
      "name": "badNonce",
      "msg": "Quote nonce does not match the enrollment's next nonce"
    },
    {
      "code": 6024,
      "name": "quoteExpired",
      "msg": "Quote expired or expiry too far in the future"
    },
    {
      "code": 6025,
      "name": "wrongPayee",
      "msg": "Payout account does not match the clinic"
    },
    {
      "code": 6026,
      "name": "wrongMint",
      "msg": "Wrong mint"
    },
    {
      "code": 6027,
      "name": "wrongFundingAccounts",
      "msg": "Wrong funding accounts for this sponsor's funding mode"
    },
    {
      "code": 6028,
      "name": "insufficientAvailable",
      "msg": "Not enough available (unreserved) funds in the sponsor pool"
    },
    {
      "code": 6029,
      "name": "reservationMismatch",
      "msg": "Reservation does not match this quote"
    },
    {
      "code": 6030,
      "name": "reservationLive",
      "msg": "Reservation still live; only the agent or her Care Key can release it before expiry"
    },
    {
      "code": 6031,
      "name": "overAgentVisitCap",
      "msg": "Above the sponsor's agent per-visit cap"
    },
    {
      "code": 6032,
      "name": "overDailyCap",
      "msg": "Above the sponsor's agent daily cap"
    },
    {
      "code": 6033,
      "name": "clinicNotAllowlisted",
      "msg": "Clinic is not on the sponsor's agent allowlist"
    },
    {
      "code": 6034,
      "name": "categoryNotAllowed",
      "msg": "Care category not allowed by the sponsor's agent policy"
    },
    {
      "code": 6035,
      "name": "allowlistTooLong",
      "msg": "Allowlist too long"
    },
    {
      "code": 6036,
      "name": "vaultModeOnly",
      "msg": "Only available for vault-funded sponsors"
    },
    {
      "code": 6037,
      "name": "categoryNotFunded",
      "msg": "This care category has no budget from the sponsor"
    },
    {
      "code": 6038,
      "name": "categoryBudgetExceeded",
      "msg": "This care category's budget is used up"
    },
    {
      "code": 6039,
      "name": "quarterVisitLimit",
      "msg": "Member has reached the sponsor's visits-per-quarter limit"
    },
    {
      "code": 6040,
      "name": "badQuarter",
      "msg": "Quarter id does not match the current calendar quarter"
    },
    {
      "code": 6041,
      "name": "categoryMismatch",
      "msg": "Reservation was made under a different care category"
    },
    {
      "code": 6042,
      "name": "overflow",
      "msg": "Math overflow"
    }
  ],
  "types": [
    {
      "name": "agentPolicy",
      "docs": [
        "Policy wallet: the sponsor's hard limits on what the agent key may pay, enforced on chain by",
        "`reserve_quote` and `pay_clinic`. PDA [\"agent_policy\", sponsor]."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "perVisitCap",
            "docs": [
              "Max the agent may pay for one visit (on top of her own per-visit cap)."
            ],
            "type": "u64"
          },
          {
            "name": "dailyCap",
            "docs": [
              "Max the agent may pay across all women per rolling UTC-day window."
            ],
            "type": "u64"
          },
          {
            "name": "autoPayMax",
            "docs": [
              "Above this the agent must have her approval signature, even if her own threshold is higher."
            ],
            "type": "u64"
          },
          {
            "name": "categories",
            "docs": [
              "Care categories (service-class bitmask) the agent may pay for."
            ],
            "type": "u8"
          },
          {
            "name": "allowlist",
            "docs": [
              "If non-empty, the agent may only pay these clinic accounts."
            ],
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "allowlistLen",
            "type": "u8"
          },
          {
            "name": "dayStart",
            "type": "i64"
          },
          {
            "name": "spentToday",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "maxVisitsPerQuarter",
            "docs": [
              "Max paid visits per member per calendar quarter (UTC). 0 = no quarterly limit."
            ],
            "type": "u16"
          },
          {
            "name": "categoryBudget",
            "docs": [
              "Per care-category budget in token base units. All zero = categories not enforced."
            ],
            "type": {
              "array": [
                "u64",
                3
              ]
            }
          },
          {
            "name": "categorySpent",
            "type": {
              "array": [
                "u64",
                3
              ]
            }
          },
          {
            "name": "categoryReserved",
            "docs": [
              "Held by live reservations, so two approval cards cannot both claim the last of a budget."
            ],
            "type": {
              "array": [
                "u64",
                3
              ]
            }
          }
        ]
      }
    },
    {
      "name": "agentPolicySet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "perVisitCap",
            "type": "u64"
          },
          {
            "name": "dailyCap",
            "type": "u64"
          },
          {
            "name": "autoPayMax",
            "type": "u64"
          },
          {
            "name": "categories",
            "type": "u8"
          },
          {
            "name": "allowlistLen",
            "type": "u8"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "careLimitsSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "maxVisitsPerQuarter",
            "type": "u16"
          },
          {
            "name": "categoryBudget",
            "type": {
              "array": [
                "u64",
                3
              ]
            }
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "carePolicy",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "policyNonce",
            "type": "u64"
          },
          {
            "name": "perVisitCap",
            "type": "u64"
          },
          {
            "name": "periodCap",
            "type": "u64"
          },
          {
            "name": "autoPayThreshold",
            "type": "u64"
          },
          {
            "name": "maxVisitsPerPeriod",
            "type": "u16"
          },
          {
            "name": "consentBits",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "clinic",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "quoteKey",
            "docs": [
              "Ed25519 key the clinic signs quotes with."
            ],
            "type": "pubkey"
          },
          {
            "name": "payout",
            "docs": [
              "Payout wallet (e.g. a Pollar-managed wallet) and its token account: the only possible destination."
            ],
            "type": "pubkey"
          },
          {
            "name": "payeeAta",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "services",
            "type": "u8"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "verifiedUntil",
            "type": "i64"
          },
          {
            "name": "verificationRef",
            "docs": [
              "Hash of the off-chain verification record. Simulated in the hackathon build."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "clinicPaused",
      "docs": [
        "The audit agent (or sponsor) paused a clinic. Moves no money."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "clinic",
            "type": "pubkey"
          },
          {
            "name": "byAgent",
            "type": "bool"
          },
          {
            "name": "reason",
            "type": "u8"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "clinicUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "clinic",
            "type": "pubkey"
          },
          {
            "name": "active",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "agent",
            "docs": [
              "Care Navigator agent key. Its only money instruction is `pay_clinic`."
            ],
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "feeTreasury",
            "type": "pubkey"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "mintBump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "enrolled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "enrollment",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "enrollment",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "careKey",
            "docs": [
              "Device-held Ed25519 key. No SOL, not linked to any login wallet. Pseudonymous."
            ],
            "type": "pubkey"
          },
          {
            "name": "intermediary",
            "type": "pubkey"
          },
          {
            "name": "enrolledAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "consentBits",
            "type": "u8"
          },
          {
            "name": "perVisitCap",
            "type": "u64"
          },
          {
            "name": "periodCap",
            "type": "u64"
          },
          {
            "name": "autoPayThreshold",
            "type": "u64"
          },
          {
            "name": "maxVisitsPerPeriod",
            "type": "u16"
          },
          {
            "name": "periodStart",
            "type": "i64"
          },
          {
            "name": "spentInPeriod",
            "type": "u64"
          },
          {
            "name": "visitsInPeriod",
            "type": "u16"
          },
          {
            "name": "totalSpent",
            "type": "u64"
          },
          {
            "name": "payments",
            "type": "u32"
          },
          {
            "name": "nextNonce",
            "docs": [
              "Replay guard: a quote must carry exactly this nonce. No per-quote rent."
            ],
            "type": "u64"
          },
          {
            "name": "policyNonce",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "enrollmentRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "byBeneficiary",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "payArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "service",
            "type": "u8"
          },
          {
            "name": "slotStart",
            "type": "i64"
          },
          {
            "name": "quoteExpiresAt",
            "type": "i64"
          },
          {
            "name": "shareScopeHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "approvalValidUntil",
            "type": "i64"
          },
          {
            "name": "decisionDigest",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "receiptCommitment",
            "docs": [
              "sha256(salt || care_key || nonce): only she (holding the salt) can open it."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "careCategory",
            "type": "u8"
          },
          {
            "name": "quarterId",
            "docs": [
              "Current calendar quarter (seeds the QuarterVisits counter); must match the clock."
            ],
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "paymentReceipt",
      "docs": [
        "One per payment. Carries no free text and no health data."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "clinic",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "service",
            "type": "u8"
          },
          {
            "name": "slotStart",
            "type": "i64"
          },
          {
            "name": "shareScopeHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "decisionDigest",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "userApproved",
            "type": "bool"
          },
          {
            "name": "leaf",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "leafIndex",
            "type": "u32"
          },
          {
            "name": "receiptsRoot",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "policySet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "policyNonce",
            "type": "u64"
          },
          {
            "name": "perVisitCap",
            "type": "u64"
          },
          {
            "name": "periodCap",
            "type": "u64"
          },
          {
            "name": "autoPayThreshold",
            "type": "u64"
          },
          {
            "name": "maxVisitsPerPeriod",
            "type": "u16"
          },
          {
            "name": "consentBits",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "poolFunded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "funder",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "totalFunded",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "poolPaused",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "quarterVisits",
      "docs": [
        "Paid visits for one member in one calendar quarter. PDA [\"visits\", enrollment, quarter_id LE],",
        "quarter_id = year * 4 + (month - 1) / 3 (UTC). Holds a count only: no clinic, no service."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "quarterId",
            "type": "u32"
          },
          {
            "name": "count",
            "type": "u16"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "quoteReserved",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "clinic",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "reservedTotal",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "reservation",
      "docs": [
        "A per-visit hold on vault funds: created when the agent accepts a clinic-signed quote (before",
        "the approval card is shown), consumed by `pay_clinic`, or released after the quote expires /",
        "she declines. PDA [\"res\", enrollment, nonce]."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "clinic",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "quoteHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "careCategory",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "reservationReleased",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "sponsor",
            "type": "pubkey"
          },
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "reason",
            "type": "u8"
          },
          {
            "name": "reservedTotal",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "reserveArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "service",
            "type": "u8"
          },
          {
            "name": "slotStart",
            "type": "i64"
          },
          {
            "name": "quoteExpiresAt",
            "type": "i64"
          },
          {
            "name": "careCategory",
            "docs": [
              "Sponsor care category (0..CARE_CATEGORIES); checked against the policy's category budgets."
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "sponsor",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "intermediary",
            "docs": [
              "Intermediary (campus health office, NGO field team) that enrols pseudonymous Care Keys."
            ],
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "allowedServices",
            "type": "u8"
          },
          {
            "name": "maxPerVisit",
            "type": "u64"
          },
          {
            "name": "maxPerPeriod",
            "type": "u64"
          },
          {
            "name": "maxVisitsPerPeriod",
            "type": "u16"
          },
          {
            "name": "periodSecs",
            "type": "i64"
          },
          {
            "name": "feeBps",
            "type": "u16"
          },
          {
            "name": "fundingMode",
            "type": "u8"
          },
          {
            "name": "reserved",
            "docs": [
              "Sum of live per-visit reservations (quotes shown for approval / being paid). Returns to available on pay/expiry/decline."
            ],
            "type": "u64"
          },
          {
            "name": "paused",
            "type": "bool"
          },
          {
            "name": "totalFunded",
            "type": "u64"
          },
          {
            "name": "totalPaid",
            "type": "u64"
          },
          {
            "name": "totalFees",
            "type": "u64"
          },
          {
            "name": "payments",
            "type": "u64"
          },
          {
            "name": "enrolled",
            "type": "u32"
          },
          {
            "name": "activeEnrollments",
            "type": "u32"
          },
          {
            "name": "clinics",
            "type": "u32"
          },
          {
            "name": "serviceCount",
            "type": {
              "array": [
                "u32",
                4
              ]
            }
          },
          {
            "name": "serviceAmount",
            "type": {
              "array": [
                "u64",
                4
              ]
            }
          },
          {
            "name": "leafCount",
            "docs": [
              "Incremental Merkle tree of salted receipt leaves (depth 16)."
            ],
            "type": "u32"
          },
          {
            "name": "frontier",
            "type": {
              "array": [
                {
                  "array": [
                    "u8",
                    32
                  ]
                },
                16
              ]
            }
          },
          {
            "name": "receiptsRoot",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "poolBump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "sponsorPolicy",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "allowedServices",
            "type": "u8"
          },
          {
            "name": "maxPerVisit",
            "type": "u64"
          },
          {
            "name": "maxPerPeriod",
            "type": "u64"
          },
          {
            "name": "maxVisitsPerPeriod",
            "type": "u16"
          },
          {
            "name": "periodSecs",
            "type": "i64"
          },
          {
            "name": "feeBps",
            "type": "u16"
          }
        ]
      }
    }
  ]
};
