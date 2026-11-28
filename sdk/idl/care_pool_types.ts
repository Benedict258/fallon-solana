/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/care_pool.json`.
 */
export type CarePool = {
  "address": "2WNoY1QVwVgEMMTPkq35tXcY2vz6VwBo62JKWXZ5AY1D",
  "metadata": {
    "name": "carePool",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Fallon sponsored care wallet: capped, clinic-quote-verified agent payments (Dev3pack 2026)"
  },
  "instructions": [
    {
      "name": "acceptEnrollment",
      "docs": [
        "The beneficiary signs her own caps. First call = on-chain consent; later calls change caps."
      ],
      "discriminator": [
        1,
        1,
        178,
        126,
        183,
        40,
        80,
        215
      ],
      "accounts": [
        {
          "name": "beneficiary",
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
                "path": "beneficiary"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "perPaymentCap",
          "type": "u64"
        },
        {
          "name": "periodCap",
          "type": "u64"
        },
        {
          "name": "autoApproveMax",
          "type": "u64"
        }
      ]
    },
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
          "name": "enroller",
          "type": "pubkey"
        },
        {
          "name": "allowedServices",
          "type": "u8"
        },
        {
          "name": "maxPerPayment",
          "type": "u64"
        },
        {
          "name": "maxPerPeriod",
          "type": "u64"
        },
        {
          "name": "periodSecs",
          "type": "i64"
        }
      ]
    },
    {
      "name": "enroll",
      "docs": [
        "The intermediary enrols a pseudonymous wallet. The sponsor never needs to know who it is."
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
          "name": "enroller",
          "writable": true,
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
                "path": "beneficiary"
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
          "name": "beneficiary",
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
        "Anyone may top up a sponsor's pool."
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
        }
      ]
    },
    {
      "name": "mintTestUsdc",
      "docs": [
        "Devnet-only test USDC faucet (the mint is a program PDA; no real value)."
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
                "path": "enrollment.beneficiary",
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
                "path": "clinic.signingKey",
                "account": "clinic"
              }
            ]
          }
        },
        {
          "name": "payout"
        },
        {
          "name": "clinicAta",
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
          "name": "receipt",
          "docs": [
            "Replay guard: a quote id can be paid once per clinic."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  99,
                  101,
                  105,
                  112,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "clinic"
              },
              {
                "kind": "arg",
                "path": "quoteId"
              }
            ]
          }
        },
        {
          "name": "trust",
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  117,
                  115,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "enrollment"
              },
              {
                "kind": "account",
                "path": "clinic"
              }
            ]
          }
        },
        {
          "name": "beneficiary",
          "signer": true,
          "optional": true
        },
        {
          "name": "instructions"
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
          "name": "quoteId",
          "type": {
            "array": [
              "u8",
              16
            ]
          }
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
          "name": "quoteExpiresAt",
          "type": "i64"
        },
        {
          "name": "commitment",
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
      "name": "registerClinic",
      "docs": [
        "Sponsor-signed clinic registry. In the hackathon build the verification behind",
        "`verification_ref` is simulated; the on-chain rule is: only registered, active,",
        "unexpired clinics can ever receive money."
      ],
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
                "path": "signingKey"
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
          "name": "signingKey",
          "type": "pubkey"
        },
        {
          "name": "payout",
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
      "name": "revokeEnrollment",
      "docs": [
        "Sponsor or enroller ends an enrolment (terminal)."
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
                "path": "enrollment.beneficiary",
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
        }
      ]
    },
    {
      "name": "setAgentEnabled",
      "docs": [
        "Her live kill-switch for the agent."
      ],
      "discriminator": [
        136,
        10,
        139,
        0,
        69,
        101,
        113,
        207
      ],
      "accounts": [
        {
          "name": "beneficiary",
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
                "path": "beneficiary"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "enabled",
          "type": "bool"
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
                "path": "clinic.signingKey",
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
      "name": "setClinicTrust",
      "docs": [
        "Trust (or untrust) a clinic for small auto-approved payments."
      ],
      "discriminator": [
        132,
        199,
        92,
        204,
        183,
        34,
        84,
        178
      ],
      "accounts": [
        {
          "name": "payer",
          "docs": [
            "Fee payer (may be the agent relaying her signed transaction)."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "beneficiary",
          "signer": true,
          "relations": [
            "enrollment"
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
                "path": "enrollment.sponsor",
                "account": "enrollment"
              },
              {
                "kind": "account",
                "path": "beneficiary"
              }
            ]
          }
        },
        {
          "name": "clinic"
        },
        {
          "name": "trust",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  114,
                  117,
                  115,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "enrollment"
              },
              {
                "kind": "account",
                "path": "clinic"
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
          "name": "trusted",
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
      "name": "updatePolicy",
      "discriminator": [
        212,
        245,
        246,
        7,
        163,
        151,
        18,
        57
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
          "name": "enroller",
          "type": "pubkey"
        },
        {
          "name": "allowedServices",
          "type": "u8"
        },
        {
          "name": "maxPerPayment",
          "type": "u64"
        },
        {
          "name": "maxPerPeriod",
          "type": "u64"
        },
        {
          "name": "periodSecs",
          "type": "i64"
        }
      ]
    },
    {
      "name": "withdraw",
      "docs": [
        "Sponsor withdraws unspent funds back to its own token account."
      ],
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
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
          "name": "authorityAta",
          "writable": true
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
    }
  ],
  "accounts": [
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
      "name": "clinicTrust",
      "discriminator": [
        146,
        160,
        184,
        142,
        41,
        102,
        181,
        98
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
      "name": "receipt",
      "discriminator": [
        39,
        154,
        73,
        106,
        80,
        102,
        145,
        153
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
      "name": "carePaid",
      "discriminator": [
        118,
        250,
        93,
        99,
        85,
        142,
        68,
        142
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
      "name": "consentUpdated",
      "discriminator": [
        61,
        124,
        224,
        3,
        170,
        177,
        128,
        187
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
      "name": "sponsorPaused",
      "msg": "Sponsor pool is paused"
    },
    {
      "code": 6006,
      "name": "notAccepted",
      "msg": "Enrollment has not been accepted by the beneficiary"
    },
    {
      "code": 6007,
      "name": "enrollmentRevoked",
      "msg": "Enrollment revoked"
    },
    {
      "code": 6008,
      "name": "agentDisabled",
      "msg": "Beneficiary has switched the agent off"
    },
    {
      "code": 6009,
      "name": "enrollmentExpired",
      "msg": "Enrollment expired"
    },
    {
      "code": 6010,
      "name": "capsAboveSponsorPolicy",
      "msg": "Caps exceed the sponsor policy"
    },
    {
      "code": 6011,
      "name": "clinicInactive",
      "msg": "Clinic is revoked or inactive"
    },
    {
      "code": 6012,
      "name": "clinicVerificationExpired",
      "msg": "Clinic verification expired"
    },
    {
      "code": 6013,
      "name": "clinicSponsorMismatch",
      "msg": "Clinic does not belong to this sponsor"
    },
    {
      "code": 6014,
      "name": "serviceNotCovered",
      "msg": "Service not offered by clinic or not covered by sponsor"
    },
    {
      "code": 6015,
      "name": "perPaymentCapExceeded",
      "msg": "Payment exceeds the per-payment cap"
    },
    {
      "code": 6016,
      "name": "periodCapExceeded",
      "msg": "Payment exceeds the remaining cap for this period"
    },
    {
      "code": 6017,
      "name": "approvalRequired",
      "msg": "Beneficiary approval required (first payment to this clinic or above auto-approve threshold)"
    },
    {
      "code": 6018,
      "name": "missingQuoteSignature",
      "msg": "Missing or malformed Ed25519 quote signature instruction"
    },
    {
      "code": 6019,
      "name": "quoteSignerMismatch",
      "msg": "Quote was not signed by the clinic's registered key"
    },
    {
      "code": 6020,
      "name": "quoteMismatch",
      "msg": "Quote contents do not match the payment"
    },
    {
      "code": 6021,
      "name": "quoteExpired",
      "msg": "Quote expired or expiry too far in the future"
    },
    {
      "code": 6022,
      "name": "payoutMismatch",
      "msg": "Payout account does not match the clinic"
    },
    {
      "code": 6023,
      "name": "invalidTrust",
      "msg": "Invalid trust account"
    },
    {
      "code": 6024,
      "name": "overflow",
      "msg": "Math overflow"
    }
  ],
  "types": [
    {
      "name": "carePaid",
      "docs": [
        "Note: deliberately carries no beneficiary key and no free text."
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
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "service",
            "type": "u8"
          },
          {
            "name": "commitment",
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
            "name": "receiptChain",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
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
            "name": "signingKey",
            "docs": [
              "Ed25519 key the clinic signs quotes with."
            ],
            "type": "pubkey"
          },
          {
            "name": "payout",
            "docs": [
              "Wallet that receives payouts (its USDC ATA is the only possible destination)."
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
              "Hash of the off-chain verification record (licence lookup etc). Simulated in the hackathon build."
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
      "name": "clinicTrust",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "clinic",
            "type": "pubkey"
          },
          {
            "name": "trusted",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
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
              "Care Navigator agent key. It can only call `pay_clinic`."
            ],
            "type": "pubkey"
          },
          {
            "name": "mint",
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
      "name": "consentUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "enrollment",
            "type": "pubkey"
          },
          {
            "name": "perPaymentCap",
            "type": "u64"
          },
          {
            "name": "periodCap",
            "type": "u64"
          },
          {
            "name": "autoApproveMax",
            "type": "u64"
          },
          {
            "name": "agentEnabled",
            "type": "bool"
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
            "name": "beneficiary",
            "docs": [
              "Pseudonymous care wallet. No name, no health data."
            ],
            "type": "pubkey"
          },
          {
            "name": "enrolledBy",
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
            "name": "accepted",
            "docs": [
              "Set when the beneficiary signs `accept_enrollment` (on-chain consent record)."
            ],
            "type": "bool"
          },
          {
            "name": "agentEnabled",
            "docs": [
              "The beneficiary's live switch for the agent. false = agent cannot pay at all."
            ],
            "type": "bool"
          },
          {
            "name": "revoked",
            "docs": [
              "Set by the sponsor or enroller. Terminal."
            ],
            "type": "bool"
          },
          {
            "name": "perPaymentCap",
            "type": "u64"
          },
          {
            "name": "periodCap",
            "type": "u64"
          },
          {
            "name": "autoApproveMax",
            "docs": [
              "Payments at or below this amount to an already-trusted clinic may run without her signature."
            ],
            "type": "u64"
          },
          {
            "name": "periodStart",
            "type": "i64"
          },
          {
            "name": "periodSpent",
            "type": "u64"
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
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "totalFunded",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "receipt",
      "docs": [
        "One per used quote: the replay guard and the receipt in one account."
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
            "name": "quoteId",
            "type": {
              "array": [
                "u8",
                16
              ]
            }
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
            "name": "paidAt",
            "type": "i64"
          },
          {
            "name": "commitment",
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
            "name": "bump",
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
            "name": "enroller",
            "docs": [
              "Intermediary (e.g. campus health office) allowed to enrol pseudonymous care wallets."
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
            "name": "maxPerPayment",
            "type": "u64"
          },
          {
            "name": "maxPerPeriod",
            "type": "u64"
          },
          {
            "name": "periodSecs",
            "type": "i64"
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
            "name": "receiptChain",
            "docs": [
              "Hash chain over salted receipt commitments: chain = sha256(chain || commitment || amount || service)."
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
          },
          {
            "name": "vaultBump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
