/* Synthetic system manifests. Digests are SHA-256 of the exact downloadable manifest bytes. */
(function(root){
  'use strict';
  const fixtures=[
  {
    "id": "hiring-platform-candidate",
    "systemId": "hiring-platform",
    "projectId": "customer",
    "system": "Hiring platform",
    "channel": "candidate",
    "revision": "8d2a71b",
    "digest": "sha256:dfd63cf6a90532330420bf4752b1067d9c67f49f15bbee55931ec5621d264a8c",
    "byteLength": 3070,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"hiring-platform\",\n  \"source\": {\n    \"repository\": \"acme/hiring-platform\",\n    \"root\": \"systems/hiring\",\n    \"revision\": \"8d2a71b\"\n  },\n  \"policy\": \"hiring-release/v3\",\n  \"datasetContract\": \"hiring-safe/v3\",\n  \"components\": [\n    {\n      \"id\": \"apps-edge\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"talent-core\",\n        \"scheduling-core\",\n        \"interview-core\"\n      ]\n    },\n    {\n      \"id\": \"talent-core\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"domain-state\",\n        \"documents\"\n      ]\n    },\n    {\n      \"id\": \"scheduling-core\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"domain-state\"\n      ]\n    },\n    {\n      \"id\": \"interview-core\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"domain-state\"\n      ]\n    },\n    {\n      \"id\": \"process-worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"integration-worker\"\n      ]\n    },\n    {\n      \"id\": \"integration-worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"projection-worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"read-model\"\n      ]\n    },\n    {\n      \"id\": \"realtime-agent-worker\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"8d2a71b\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"events\"\n      ]\n    },\n    {\n      \"id\": \"domain-state\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": true,\n      \"dependsOn\": [\n        \"events\"\n      ]\n    },\n    {\n      \"id\": \"read-model\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"documents\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"events\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"projection-worker\"\n      ]\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "hiring-platform",
      "source": {
        "repository": "acme/hiring-platform",
        "root": "systems/hiring",
        "revision": "8d2a71b"
      },
      "policy": "hiring-release/v3",
      "datasetContract": "hiring-safe/v3",
      "components": [
        {
          "id": "apps-edge",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": [
            "talent-core",
            "scheduling-core",
            "interview-core"
          ]
        },
        {
          "id": "talent-core",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": [
            "domain-state",
            "documents"
          ]
        },
        {
          "id": "scheduling-core",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": [
            "domain-state"
          ]
        },
        {
          "id": "interview-core",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": [
            "domain-state"
          ]
        },
        {
          "id": "process-worker",
          "kind": "worker",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": [
            "integration-worker"
          ]
        },
        {
          "id": "integration-worker",
          "kind": "worker",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "projection-worker",
          "kind": "worker",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": [
            "read-model"
          ]
        },
        {
          "id": "realtime-agent-worker",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "8d2a71b",
          "retain": false,
          "dependsOn": [
            "events"
          ]
        },
        {
          "id": "domain-state",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Branchline native",
          "revision": "v17",
          "retain": true,
          "dependsOn": [
            "events"
          ]
        },
        {
          "id": "read-model",
          "kind": "database",
          "provider": "D1",
          "input": "Branchline native",
          "revision": "v17",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "documents",
          "kind": "object-store",
          "provider": "R2",
          "input": "Branchline native",
          "revision": "v17",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "events",
          "kind": "queue",
          "provider": "Queues",
          "input": "Branchline native",
          "revision": "v17",
          "retain": false,
          "dependsOn": [
            "projection-worker"
          ]
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/hiring-platform",
      "root": "systems/hiring",
      "commit": "8d2a71b",
      "invocation": "fixture-build/hiring-platform/candidate",
      "inputs": [
        "Branchline native"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "hiring-platform-baseline",
    "systemId": "hiring-platform",
    "projectId": "customer",
    "system": "Hiring platform",
    "channel": "baseline",
    "revision": "71e90ac",
    "digest": "sha256:43701bba70214dd5095fa49f017ca7968da04c5fc065c9f3106febff81efe08e",
    "byteLength": 3070,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"hiring-platform\",\n  \"source\": {\n    \"repository\": \"acme/hiring-platform\",\n    \"root\": \"systems/hiring\",\n    \"revision\": \"71e90ac\"\n  },\n  \"policy\": \"hiring-release/v3\",\n  \"datasetContract\": \"hiring-safe/v3\",\n  \"components\": [\n    {\n      \"id\": \"apps-edge\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"talent-core\",\n        \"scheduling-core\",\n        \"interview-core\"\n      ]\n    },\n    {\n      \"id\": \"talent-core\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"domain-state\",\n        \"documents\"\n      ]\n    },\n    {\n      \"id\": \"scheduling-core\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"domain-state\"\n      ]\n    },\n    {\n      \"id\": \"interview-core\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"domain-state\"\n      ]\n    },\n    {\n      \"id\": \"process-worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"integration-worker\"\n      ]\n    },\n    {\n      \"id\": \"integration-worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"projection-worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"read-model\"\n      ]\n    },\n    {\n      \"id\": \"realtime-agent-worker\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"71e90ac\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"events\"\n      ]\n    },\n    {\n      \"id\": \"domain-state\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": true,\n      \"dependsOn\": [\n        \"events\"\n      ]\n    },\n    {\n      \"id\": \"read-model\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"documents\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"events\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Branchline native\",\n      \"revision\": \"v17\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"projection-worker\"\n      ]\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "hiring-platform",
      "source": {
        "repository": "acme/hiring-platform",
        "root": "systems/hiring",
        "revision": "71e90ac"
      },
      "policy": "hiring-release/v3",
      "datasetContract": "hiring-safe/v3",
      "components": [
        {
          "id": "apps-edge",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": [
            "talent-core",
            "scheduling-core",
            "interview-core"
          ]
        },
        {
          "id": "talent-core",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": [
            "domain-state",
            "documents"
          ]
        },
        {
          "id": "scheduling-core",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": [
            "domain-state"
          ]
        },
        {
          "id": "interview-core",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": [
            "domain-state"
          ]
        },
        {
          "id": "process-worker",
          "kind": "worker",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": [
            "integration-worker"
          ]
        },
        {
          "id": "integration-worker",
          "kind": "worker",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "projection-worker",
          "kind": "worker",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": [
            "read-model"
          ]
        },
        {
          "id": "realtime-agent-worker",
          "kind": "service",
          "provider": "Workers",
          "input": "Branchline native",
          "revision": "71e90ac",
          "retain": false,
          "dependsOn": [
            "events"
          ]
        },
        {
          "id": "domain-state",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Branchline native",
          "revision": "v17",
          "retain": true,
          "dependsOn": [
            "events"
          ]
        },
        {
          "id": "read-model",
          "kind": "database",
          "provider": "D1",
          "input": "Branchline native",
          "revision": "v17",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "documents",
          "kind": "object-store",
          "provider": "R2",
          "input": "Branchline native",
          "revision": "v17",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "events",
          "kind": "queue",
          "provider": "Queues",
          "input": "Branchline native",
          "revision": "v17",
          "retain": false,
          "dependsOn": [
            "projection-worker"
          ]
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/hiring-platform",
      "root": "systems/hiring",
      "commit": "71e90ac",
      "invocation": "fixture-build/hiring-platform/baseline",
      "inputs": [
        "Branchline native"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "checkout-candidate",
    "systemId": "checkout",
    "projectId": "commerce",
    "system": "Checkout",
    "channel": "candidate",
    "revision": "8fa26d9",
    "digest": "sha256:8558305e04c5d6b5cc98127a5348fc70d92bf6b92598674ad8b7daa0c41ec9b9",
    "byteLength": 2333,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"checkout\",\n  \"source\": {\n    \"repository\": \"acme/commerce\",\n    \"root\": \"systems/checkout\",\n    \"revision\": \"8fa26d9\"\n  },\n  \"policy\": \"checkout-release/v18\",\n  \"datasetContract\": \"commerce-safe/v7\",\n  \"components\": [\n    {\n      \"id\": \"web\",\n      \"kind\": \"frontend\",\n      \"provider\": \"Vercel\",\n      \"input\": \"Vercel\",\n      \"revision\": \"8fa26d9\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"api\"\n      ]\n    },\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"8fa26d9\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"sessions\",\n        \"orders\",\n        \"queue\",\n        \"assets\",\n        \"payments\"\n      ]\n    },\n    {\n      \"id\": \"sessions\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"orders\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"queue\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"consumer\"\n      ]\n    },\n    {\n      \"id\": \"consumer\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"8fa26d9\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"ledger\",\n        \"mail\"\n      ]\n    },\n    {\n      \"id\": \"assets\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"ledger\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Helm\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"payments\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"mail\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Stateful emulator\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "checkout",
      "source": {
        "repository": "acme/commerce",
        "root": "systems/checkout",
        "revision": "8fa26d9"
      },
      "policy": "checkout-release/v18",
      "datasetContract": "commerce-safe/v7",
      "components": [
        {
          "id": "web",
          "kind": "frontend",
          "provider": "Vercel",
          "input": "Vercel",
          "revision": "8fa26d9",
          "retain": false,
          "dependsOn": [
            "api"
          ]
        },
        {
          "id": "api",
          "kind": "service",
          "provider": "Workers",
          "input": "Wrangler",
          "revision": "8fa26d9",
          "retain": false,
          "dependsOn": [
            "sessions",
            "orders",
            "queue",
            "assets",
            "payments"
          ]
        },
        {
          "id": "sessions",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "orders",
          "kind": "database",
          "provider": "D1",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "queue",
          "kind": "queue",
          "provider": "Queues",
          "input": "Wrangler",
          "revision": "v18",
          "retain": false,
          "dependsOn": [
            "consumer"
          ]
        },
        {
          "id": "consumer",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "8fa26d9",
          "retain": false,
          "dependsOn": [
            "ledger",
            "mail"
          ]
        },
        {
          "id": "assets",
          "kind": "object-store",
          "provider": "R2",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "ledger",
          "kind": "database",
          "provider": "Postgres",
          "input": "Helm",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "payments",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "mail",
          "kind": "sandbox",
          "provider": "Stateful emulator",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/commerce",
      "root": "systems/checkout",
      "commit": "8fa26d9",
      "invocation": "fixture-build/checkout/candidate",
      "inputs": [
        "Wrangler",
        "Vercel",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "checkout-baseline",
    "systemId": "checkout",
    "projectId": "commerce",
    "system": "Checkout",
    "channel": "baseline",
    "revision": "8a04e12",
    "digest": "sha256:059ea793a68464bf09711f386d5075b942affe361e56a6dc406638aa6c9466f0",
    "byteLength": 2333,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"checkout\",\n  \"source\": {\n    \"repository\": \"acme/commerce\",\n    \"root\": \"systems/checkout\",\n    \"revision\": \"8a04e12\"\n  },\n  \"policy\": \"checkout-release/v18\",\n  \"datasetContract\": \"commerce-safe/v7\",\n  \"components\": [\n    {\n      \"id\": \"web\",\n      \"kind\": \"frontend\",\n      \"provider\": \"Vercel\",\n      \"input\": \"Vercel\",\n      \"revision\": \"8a04e12\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"api\"\n      ]\n    },\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"8a04e12\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"sessions\",\n        \"orders\",\n        \"queue\",\n        \"assets\",\n        \"payments\"\n      ]\n    },\n    {\n      \"id\": \"sessions\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"orders\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"queue\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"consumer\"\n      ]\n    },\n    {\n      \"id\": \"consumer\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"8a04e12\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"ledger\",\n        \"mail\"\n      ]\n    },\n    {\n      \"id\": \"assets\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"ledger\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Helm\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"payments\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"mail\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Stateful emulator\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "checkout",
      "source": {
        "repository": "acme/commerce",
        "root": "systems/checkout",
        "revision": "8a04e12"
      },
      "policy": "checkout-release/v18",
      "datasetContract": "commerce-safe/v7",
      "components": [
        {
          "id": "web",
          "kind": "frontend",
          "provider": "Vercel",
          "input": "Vercel",
          "revision": "8a04e12",
          "retain": false,
          "dependsOn": [
            "api"
          ]
        },
        {
          "id": "api",
          "kind": "service",
          "provider": "Workers",
          "input": "Wrangler",
          "revision": "8a04e12",
          "retain": false,
          "dependsOn": [
            "sessions",
            "orders",
            "queue",
            "assets",
            "payments"
          ]
        },
        {
          "id": "sessions",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "orders",
          "kind": "database",
          "provider": "D1",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "queue",
          "kind": "queue",
          "provider": "Queues",
          "input": "Wrangler",
          "revision": "v18",
          "retain": false,
          "dependsOn": [
            "consumer"
          ]
        },
        {
          "id": "consumer",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "8a04e12",
          "retain": false,
          "dependsOn": [
            "ledger",
            "mail"
          ]
        },
        {
          "id": "assets",
          "kind": "object-store",
          "provider": "R2",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "ledger",
          "kind": "database",
          "provider": "Postgres",
          "input": "Helm",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "payments",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "mail",
          "kind": "sandbox",
          "provider": "Stateful emulator",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/commerce",
      "root": "systems/checkout",
      "commit": "8a04e12",
      "invocation": "fixture-build/checkout/baseline",
      "inputs": [
        "Wrangler",
        "Vercel",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "checkout-receipt-pipeline",
    "systemId": "checkout",
    "projectId": "commerce",
    "system": "Checkout",
    "channel": "receipt-pipeline",
    "revision": "d7e29b1",
    "digest": "sha256:f53ecfe994a09d30f6c8a64a1f33fc43c086d7adaab3087677a94e78fe69161b",
    "byteLength": 2333,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"checkout\",\n  \"source\": {\n    \"repository\": \"acme/commerce\",\n    \"root\": \"systems/checkout\",\n    \"revision\": \"d7e29b1\"\n  },\n  \"policy\": \"checkout-release/v18\",\n  \"datasetContract\": \"commerce-safe/v7\",\n  \"components\": [\n    {\n      \"id\": \"web\",\n      \"kind\": \"frontend\",\n      \"provider\": \"Vercel\",\n      \"input\": \"Vercel\",\n      \"revision\": \"d7e29b1\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"api\"\n      ]\n    },\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"d7e29b1\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"sessions\",\n        \"orders\",\n        \"queue\",\n        \"assets\",\n        \"payments\"\n      ]\n    },\n    {\n      \"id\": \"sessions\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"orders\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"queue\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"consumer\"\n      ]\n    },\n    {\n      \"id\": \"consumer\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"d7e29b1\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"ledger\",\n        \"mail\"\n      ]\n    },\n    {\n      \"id\": \"assets\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"ledger\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Helm\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"payments\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"mail\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Stateful emulator\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "checkout",
      "source": {
        "repository": "acme/commerce",
        "root": "systems/checkout",
        "revision": "d7e29b1"
      },
      "policy": "checkout-release/v18",
      "datasetContract": "commerce-safe/v7",
      "components": [
        {
          "id": "web",
          "kind": "frontend",
          "provider": "Vercel",
          "input": "Vercel",
          "revision": "d7e29b1",
          "retain": false,
          "dependsOn": [
            "api"
          ]
        },
        {
          "id": "api",
          "kind": "service",
          "provider": "Workers",
          "input": "Wrangler",
          "revision": "d7e29b1",
          "retain": false,
          "dependsOn": [
            "sessions",
            "orders",
            "queue",
            "assets",
            "payments"
          ]
        },
        {
          "id": "sessions",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "orders",
          "kind": "database",
          "provider": "D1",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "queue",
          "kind": "queue",
          "provider": "Queues",
          "input": "Wrangler",
          "revision": "v18",
          "retain": false,
          "dependsOn": [
            "consumer"
          ]
        },
        {
          "id": "consumer",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "d7e29b1",
          "retain": false,
          "dependsOn": [
            "ledger",
            "mail"
          ]
        },
        {
          "id": "assets",
          "kind": "object-store",
          "provider": "R2",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "ledger",
          "kind": "database",
          "provider": "Postgres",
          "input": "Helm",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "payments",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "mail",
          "kind": "sandbox",
          "provider": "Stateful emulator",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/commerce",
      "root": "systems/checkout",
      "commit": "d7e29b1",
      "invocation": "fixture-build/checkout/receipt-pipeline",
      "inputs": [
        "Wrangler",
        "Vercel",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "checkout-compatibility",
    "systemId": "checkout",
    "projectId": "commerce",
    "system": "Checkout",
    "channel": "compatibility",
    "revision": "2b1c07a",
    "digest": "sha256:f4271bc357664f7c5052c9bcef6cbb66c606a5d9c49019f5a466e307c8cd723f",
    "byteLength": 2333,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"checkout\",\n  \"source\": {\n    \"repository\": \"acme/commerce\",\n    \"root\": \"systems/checkout\",\n    \"revision\": \"2b1c07a\"\n  },\n  \"policy\": \"checkout-release/v18\",\n  \"datasetContract\": \"commerce-safe/v7\",\n  \"components\": [\n    {\n      \"id\": \"web\",\n      \"kind\": \"frontend\",\n      \"provider\": \"Vercel\",\n      \"input\": \"Vercel\",\n      \"revision\": \"2b1c07a\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"api\"\n      ]\n    },\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"2b1c07a\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"sessions\",\n        \"orders\",\n        \"queue\",\n        \"assets\",\n        \"payments\"\n      ]\n    },\n    {\n      \"id\": \"sessions\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"orders\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"queue\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"consumer\"\n      ]\n    },\n    {\n      \"id\": \"consumer\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"2b1c07a\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"ledger\",\n        \"mail\"\n      ]\n    },\n    {\n      \"id\": \"assets\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"ledger\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Helm\",\n      \"revision\": \"v18\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"payments\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"mail\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Stateful emulator\",\n      \"input\": \"Custom\",\n      \"revision\": \"v18\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "checkout",
      "source": {
        "repository": "acme/commerce",
        "root": "systems/checkout",
        "revision": "2b1c07a"
      },
      "policy": "checkout-release/v18",
      "datasetContract": "commerce-safe/v7",
      "components": [
        {
          "id": "web",
          "kind": "frontend",
          "provider": "Vercel",
          "input": "Vercel",
          "revision": "2b1c07a",
          "retain": false,
          "dependsOn": [
            "api"
          ]
        },
        {
          "id": "api",
          "kind": "service",
          "provider": "Workers",
          "input": "Wrangler",
          "revision": "2b1c07a",
          "retain": false,
          "dependsOn": [
            "sessions",
            "orders",
            "queue",
            "assets",
            "payments"
          ]
        },
        {
          "id": "sessions",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "orders",
          "kind": "database",
          "provider": "D1",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "queue",
          "kind": "queue",
          "provider": "Queues",
          "input": "Wrangler",
          "revision": "v18",
          "retain": false,
          "dependsOn": [
            "consumer"
          ]
        },
        {
          "id": "consumer",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "2b1c07a",
          "retain": false,
          "dependsOn": [
            "ledger",
            "mail"
          ]
        },
        {
          "id": "assets",
          "kind": "object-store",
          "provider": "R2",
          "input": "Wrangler",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "ledger",
          "kind": "database",
          "provider": "Postgres",
          "input": "Helm",
          "revision": "v18",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "payments",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "mail",
          "kind": "sandbox",
          "provider": "Stateful emulator",
          "input": "Custom",
          "revision": "v18",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/commerce",
      "root": "systems/checkout",
      "commit": "2b1c07a",
      "invocation": "fixture-build/checkout/compatibility",
      "inputs": [
        "Wrangler",
        "Vercel",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "fulfillment-candidate",
    "systemId": "fulfillment",
    "projectId": "commerce",
    "system": "Fulfillment",
    "channel": "candidate",
    "revision": "39c72a1",
    "digest": "sha256:4172028acc5c90bcd0a7ec075a54a9c185ecd2d4bc16c46b9d45280214d1f505",
    "byteLength": 1737,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"fulfillment\",\n  \"source\": {\n    \"repository\": \"acme/commerce\",\n    \"root\": \"systems/fulfillment\",\n    \"revision\": \"39c72a1\"\n  },\n  \"policy\": \"fulfillment-release/v12\",\n  \"datasetContract\": \"warehouse-safe/v4\",\n  \"components\": [\n    {\n      \"id\": \"gateway\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"39c72a1\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"reserve\",\n        \"jobs\"\n      ]\n    },\n    {\n      \"id\": \"reserve\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"39c72a1\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"warehouse\"\n      ]\n    },\n    {\n      \"id\": \"jobs\",\n      \"kind\": \"queue\",\n      \"provider\": \"SQS\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v12\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"worker\"\n      ]\n    },\n    {\n      \"id\": \"worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"39c72a1\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"labels\",\n        \"carrier\"\n      ]\n    },\n    {\n      \"id\": \"warehouse\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v12\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"labels\",\n      \"kind\": \"object-store\",\n      \"provider\": \"S3\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v12\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"carrier\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v12\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "fulfillment",
      "source": {
        "repository": "acme/commerce",
        "root": "systems/fulfillment",
        "revision": "39c72a1"
      },
      "policy": "fulfillment-release/v12",
      "datasetContract": "warehouse-safe/v4",
      "components": [
        {
          "id": "gateway",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "39c72a1",
          "retain": false,
          "dependsOn": [
            "reserve",
            "jobs"
          ]
        },
        {
          "id": "reserve",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "39c72a1",
          "retain": false,
          "dependsOn": [
            "warehouse"
          ]
        },
        {
          "id": "jobs",
          "kind": "queue",
          "provider": "SQS",
          "input": "Terraform",
          "revision": "v12",
          "retain": false,
          "dependsOn": [
            "worker"
          ]
        },
        {
          "id": "worker",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "39c72a1",
          "retain": false,
          "dependsOn": [
            "labels",
            "carrier"
          ]
        },
        {
          "id": "warehouse",
          "kind": "database",
          "provider": "Postgres",
          "input": "Terraform",
          "revision": "v12",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "labels",
          "kind": "object-store",
          "provider": "S3",
          "input": "Terraform",
          "revision": "v12",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "carrier",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v12",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/commerce",
      "root": "systems/fulfillment",
      "commit": "39c72a1",
      "invocation": "fixture-build/fulfillment/candidate",
      "inputs": [
        "Terraform",
        "Atlantis",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "fulfillment-baseline",
    "systemId": "fulfillment",
    "projectId": "commerce",
    "system": "Fulfillment",
    "channel": "baseline",
    "revision": "2c8d991",
    "digest": "sha256:1f478f627d7d1458a3942956e583539f01082d4b9212f9f8b4d488825ba6b629",
    "byteLength": 1737,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"fulfillment\",\n  \"source\": {\n    \"repository\": \"acme/commerce\",\n    \"root\": \"systems/fulfillment\",\n    \"revision\": \"2c8d991\"\n  },\n  \"policy\": \"fulfillment-release/v12\",\n  \"datasetContract\": \"warehouse-safe/v4\",\n  \"components\": [\n    {\n      \"id\": \"gateway\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"2c8d991\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"reserve\",\n        \"jobs\"\n      ]\n    },\n    {\n      \"id\": \"reserve\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"2c8d991\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"warehouse\"\n      ]\n    },\n    {\n      \"id\": \"jobs\",\n      \"kind\": \"queue\",\n      \"provider\": \"SQS\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v12\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"worker\"\n      ]\n    },\n    {\n      \"id\": \"worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"2c8d991\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"labels\",\n        \"carrier\"\n      ]\n    },\n    {\n      \"id\": \"warehouse\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v12\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"labels\",\n      \"kind\": \"object-store\",\n      \"provider\": \"S3\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v12\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"carrier\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v12\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "fulfillment",
      "source": {
        "repository": "acme/commerce",
        "root": "systems/fulfillment",
        "revision": "2c8d991"
      },
      "policy": "fulfillment-release/v12",
      "datasetContract": "warehouse-safe/v4",
      "components": [
        {
          "id": "gateway",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "2c8d991",
          "retain": false,
          "dependsOn": [
            "reserve",
            "jobs"
          ]
        },
        {
          "id": "reserve",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "2c8d991",
          "retain": false,
          "dependsOn": [
            "warehouse"
          ]
        },
        {
          "id": "jobs",
          "kind": "queue",
          "provider": "SQS",
          "input": "Terraform",
          "revision": "v12",
          "retain": false,
          "dependsOn": [
            "worker"
          ]
        },
        {
          "id": "worker",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "2c8d991",
          "retain": false,
          "dependsOn": [
            "labels",
            "carrier"
          ]
        },
        {
          "id": "warehouse",
          "kind": "database",
          "provider": "Postgres",
          "input": "Terraform",
          "revision": "v12",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "labels",
          "kind": "object-store",
          "provider": "S3",
          "input": "Terraform",
          "revision": "v12",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "carrier",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v12",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/commerce",
      "root": "systems/fulfillment",
      "commit": "2c8d991",
      "invocation": "fixture-build/fulfillment/baseline",
      "inputs": [
        "Terraform",
        "Atlantis",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "identity-candidate",
    "systemId": "identity",
    "projectId": "customer",
    "system": "Identity",
    "channel": "candidate",
    "revision": "e73fa12",
    "digest": "sha256:3b2bce46ebed02f1710509f436e2d26db4f497c9423b4e2a38f37fef3bb86060",
    "byteLength": 1500,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"identity\",\n  \"source\": {\n    \"repository\": \"acme/customer-platform\",\n    \"root\": \"services/identity\",\n    \"revision\": \"e73fa12\"\n  },\n  \"policy\": \"identity-release/v9\",\n  \"datasetContract\": \"identity-safe/v6\",\n  \"components\": [\n    {\n      \"id\": \"auth\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"e73fa12\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"sessions\",\n        \"members\",\n        \"profiles\",\n        \"idp\"\n      ]\n    },\n    {\n      \"id\": \"sessions\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v9\",\n      \"retain\": true,\n      \"dependsOn\": [\n        \"events\"\n      ]\n    },\n    {\n      \"id\": \"members\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v9\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"profiles\",\n      \"kind\": \"database\",\n      \"provider\": \"Turso\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v9\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"events\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v9\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"idp\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v9\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "identity",
      "source": {
        "repository": "acme/customer-platform",
        "root": "services/identity",
        "revision": "e73fa12"
      },
      "policy": "identity-release/v9",
      "datasetContract": "identity-safe/v6",
      "components": [
        {
          "id": "auth",
          "kind": "service",
          "provider": "Workers",
          "input": "Alchemy",
          "revision": "e73fa12",
          "retain": false,
          "dependsOn": [
            "sessions",
            "members",
            "profiles",
            "idp"
          ]
        },
        {
          "id": "sessions",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Alchemy",
          "revision": "v9",
          "retain": true,
          "dependsOn": [
            "events"
          ]
        },
        {
          "id": "members",
          "kind": "database",
          "provider": "D1",
          "input": "Alchemy",
          "revision": "v9",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "profiles",
          "kind": "database",
          "provider": "Turso",
          "input": "Alchemy",
          "revision": "v9",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "events",
          "kind": "queue",
          "provider": "Queues",
          "input": "Wrangler",
          "revision": "v9",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "idp",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v9",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/customer-platform",
      "root": "services/identity",
      "commit": "e73fa12",
      "invocation": "fixture-build/identity/candidate",
      "inputs": [
        "Alchemy",
        "Wrangler"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "identity-baseline",
    "systemId": "identity",
    "projectId": "customer",
    "system": "Identity",
    "channel": "baseline",
    "revision": "c188e30",
    "digest": "sha256:b49e0513ab37e15673f89e05d333b5d5f968ab93b6262d98fbce21a7f7306dc4",
    "byteLength": 1500,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"identity\",\n  \"source\": {\n    \"repository\": \"acme/customer-platform\",\n    \"root\": \"services/identity\",\n    \"revision\": \"c188e30\"\n  },\n  \"policy\": \"identity-release/v9\",\n  \"datasetContract\": \"identity-safe/v6\",\n  \"components\": [\n    {\n      \"id\": \"auth\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"c188e30\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"sessions\",\n        \"members\",\n        \"profiles\",\n        \"idp\"\n      ]\n    },\n    {\n      \"id\": \"sessions\",\n      \"kind\": \"state\",\n      \"provider\": \"Durable Objects\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v9\",\n      \"retain\": true,\n      \"dependsOn\": [\n        \"events\"\n      ]\n    },\n    {\n      \"id\": \"members\",\n      \"kind\": \"database\",\n      \"provider\": \"D1\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v9\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"profiles\",\n      \"kind\": \"database\",\n      \"provider\": \"Turso\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v9\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"events\",\n      \"kind\": \"queue\",\n      \"provider\": \"Queues\",\n      \"input\": \"Wrangler\",\n      \"revision\": \"v9\",\n      \"retain\": false,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"idp\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Provider sandbox\",\n      \"input\": \"Custom\",\n      \"revision\": \"v9\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "identity",
      "source": {
        "repository": "acme/customer-platform",
        "root": "services/identity",
        "revision": "c188e30"
      },
      "policy": "identity-release/v9",
      "datasetContract": "identity-safe/v6",
      "components": [
        {
          "id": "auth",
          "kind": "service",
          "provider": "Workers",
          "input": "Alchemy",
          "revision": "c188e30",
          "retain": false,
          "dependsOn": [
            "sessions",
            "members",
            "profiles",
            "idp"
          ]
        },
        {
          "id": "sessions",
          "kind": "state",
          "provider": "Durable Objects",
          "input": "Alchemy",
          "revision": "v9",
          "retain": true,
          "dependsOn": [
            "events"
          ]
        },
        {
          "id": "members",
          "kind": "database",
          "provider": "D1",
          "input": "Alchemy",
          "revision": "v9",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "profiles",
          "kind": "database",
          "provider": "Turso",
          "input": "Alchemy",
          "revision": "v9",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "events",
          "kind": "queue",
          "provider": "Queues",
          "input": "Wrangler",
          "revision": "v9",
          "retain": false,
          "dependsOn": []
        },
        {
          "id": "idp",
          "kind": "sandbox",
          "provider": "Provider sandbox",
          "input": "Custom",
          "revision": "v9",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/customer-platform",
      "root": "services/identity",
      "commit": "c188e30",
      "invocation": "fixture-build/identity/baseline",
      "inputs": [
        "Alchemy",
        "Wrangler"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "notifications-candidate",
    "systemId": "notifications",
    "projectId": "customer",
    "system": "Notifications",
    "channel": "candidate",
    "revision": "7bc39d2",
    "digest": "sha256:614548d5e1d4807ebcabea3c817a93ab778566a7c893fa519d18d859d916c889",
    "byteLength": 1522,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"notifications\",\n  \"source\": {\n    \"repository\": \"acme/customer-platform\",\n    \"root\": \"services/notifications\",\n    \"revision\": \"7bc39d2\"\n  },\n  \"policy\": \"notifications-release/v6\",\n  \"datasetContract\": \"messaging-safe/v5\",\n  \"components\": [\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Lambda\",\n      \"input\": \"CDK\",\n      \"revision\": \"7bc39d2\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"preferences\",\n        \"outbox\"\n      ]\n    },\n    {\n      \"id\": \"outbox\",\n      \"kind\": \"queue\",\n      \"provider\": \"SQS\",\n      \"input\": \"CDK\",\n      \"revision\": \"v6\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"worker\"\n      ]\n    },\n    {\n      \"id\": \"worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Lambda\",\n      \"input\": \"CDK\",\n      \"revision\": \"7bc39d2\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"templates\",\n        \"capture\"\n      ]\n    },\n    {\n      \"id\": \"preferences\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v6\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"templates\",\n      \"kind\": \"object-store\",\n      \"provider\": \"S3\",\n      \"input\": \"CDK\",\n      \"revision\": \"v6\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"capture\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Stateful emulator\",\n      \"input\": \"Custom\",\n      \"revision\": \"v6\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "notifications",
      "source": {
        "repository": "acme/customer-platform",
        "root": "services/notifications",
        "revision": "7bc39d2"
      },
      "policy": "notifications-release/v6",
      "datasetContract": "messaging-safe/v5",
      "components": [
        {
          "id": "api",
          "kind": "service",
          "provider": "Lambda",
          "input": "CDK",
          "revision": "7bc39d2",
          "retain": false,
          "dependsOn": [
            "preferences",
            "outbox"
          ]
        },
        {
          "id": "outbox",
          "kind": "queue",
          "provider": "SQS",
          "input": "CDK",
          "revision": "v6",
          "retain": false,
          "dependsOn": [
            "worker"
          ]
        },
        {
          "id": "worker",
          "kind": "worker",
          "provider": "Lambda",
          "input": "CDK",
          "revision": "7bc39d2",
          "retain": false,
          "dependsOn": [
            "templates",
            "capture"
          ]
        },
        {
          "id": "preferences",
          "kind": "database",
          "provider": "Postgres",
          "input": "Terraform",
          "revision": "v6",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "templates",
          "kind": "object-store",
          "provider": "S3",
          "input": "CDK",
          "revision": "v6",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "capture",
          "kind": "sandbox",
          "provider": "Stateful emulator",
          "input": "Custom",
          "revision": "v6",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/customer-platform",
      "root": "services/notifications",
      "commit": "7bc39d2",
      "invocation": "fixture-build/notifications/candidate",
      "inputs": [
        "CDK",
        "Terraform"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "notifications-baseline",
    "systemId": "notifications",
    "projectId": "customer",
    "system": "Notifications",
    "channel": "baseline",
    "revision": "f2a81a4",
    "digest": "sha256:cb9b9b7740116243b9785f5613c41d9266a1669ccebe0676548a3a5109b594bd",
    "byteLength": 1522,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"notifications\",\n  \"source\": {\n    \"repository\": \"acme/customer-platform\",\n    \"root\": \"services/notifications\",\n    \"revision\": \"f2a81a4\"\n  },\n  \"policy\": \"notifications-release/v6\",\n  \"datasetContract\": \"messaging-safe/v5\",\n  \"components\": [\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Lambda\",\n      \"input\": \"CDK\",\n      \"revision\": \"f2a81a4\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"preferences\",\n        \"outbox\"\n      ]\n    },\n    {\n      \"id\": \"outbox\",\n      \"kind\": \"queue\",\n      \"provider\": \"SQS\",\n      \"input\": \"CDK\",\n      \"revision\": \"v6\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"worker\"\n      ]\n    },\n    {\n      \"id\": \"worker\",\n      \"kind\": \"worker\",\n      \"provider\": \"Lambda\",\n      \"input\": \"CDK\",\n      \"revision\": \"f2a81a4\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"templates\",\n        \"capture\"\n      ]\n    },\n    {\n      \"id\": \"preferences\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v6\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"templates\",\n      \"kind\": \"object-store\",\n      \"provider\": \"S3\",\n      \"input\": \"CDK\",\n      \"revision\": \"v6\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"capture\",\n      \"kind\": \"sandbox\",\n      \"provider\": \"Stateful emulator\",\n      \"input\": \"Custom\",\n      \"revision\": \"v6\",\n      \"retain\": false,\n      \"dependsOn\": []\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "notifications",
      "source": {
        "repository": "acme/customer-platform",
        "root": "services/notifications",
        "revision": "f2a81a4"
      },
      "policy": "notifications-release/v6",
      "datasetContract": "messaging-safe/v5",
      "components": [
        {
          "id": "api",
          "kind": "service",
          "provider": "Lambda",
          "input": "CDK",
          "revision": "f2a81a4",
          "retain": false,
          "dependsOn": [
            "preferences",
            "outbox"
          ]
        },
        {
          "id": "outbox",
          "kind": "queue",
          "provider": "SQS",
          "input": "CDK",
          "revision": "v6",
          "retain": false,
          "dependsOn": [
            "worker"
          ]
        },
        {
          "id": "worker",
          "kind": "worker",
          "provider": "Lambda",
          "input": "CDK",
          "revision": "f2a81a4",
          "retain": false,
          "dependsOn": [
            "templates",
            "capture"
          ]
        },
        {
          "id": "preferences",
          "kind": "database",
          "provider": "Postgres",
          "input": "Terraform",
          "revision": "v6",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "templates",
          "kind": "object-store",
          "provider": "S3",
          "input": "CDK",
          "revision": "v6",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "capture",
          "kind": "sandbox",
          "provider": "Stateful emulator",
          "input": "Custom",
          "revision": "v6",
          "retain": false,
          "dependsOn": []
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/customer-platform",
      "root": "services/notifications",
      "commit": "f2a81a4",
      "invocation": "fixture-build/notifications/baseline",
      "inputs": [
        "CDK",
        "Terraform"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "search-candidate",
    "systemId": "search",
    "projectId": "intelligence",
    "system": "Search",
    "channel": "candidate",
    "revision": "a65b3e9",
    "digest": "sha256:985f4287dcef5841c6cbf6eb0b9c54029e791d27acd69a9f36281582bd0b0a73",
    "byteLength": 1498,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"search\",\n  \"source\": {\n    \"repository\": \"acme/intelligence\",\n    \"root\": \"systems/search\",\n    \"revision\": \"a65b3e9\"\n  },\n  \"policy\": \"search-release/v14\",\n  \"datasetContract\": \"search-safe/v8\",\n  \"components\": [\n    {\n      \"id\": \"web\",\n      \"kind\": \"frontend\",\n      \"provider\": \"Vercel\",\n      \"input\": \"Vercel\",\n      \"revision\": \"a65b3e9\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"api\"\n      ]\n    },\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"a65b3e9\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"rank\"\n      ]\n    },\n    {\n      \"id\": \"rank\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"a65b3e9\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"index\"\n      ]\n    },\n    {\n      \"id\": \"index\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Helm\",\n      \"revision\": \"v14\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"documents\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v14\",\n      \"retain\": true,\n      \"dependsOn\": [\n        \"ingest\"\n      ]\n    },\n    {\n      \"id\": \"ingest\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"a65b3e9\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"index\"\n      ]\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "search",
      "source": {
        "repository": "acme/intelligence",
        "root": "systems/search",
        "revision": "a65b3e9"
      },
      "policy": "search-release/v14",
      "datasetContract": "search-safe/v8",
      "components": [
        {
          "id": "web",
          "kind": "frontend",
          "provider": "Vercel",
          "input": "Vercel",
          "revision": "a65b3e9",
          "retain": false,
          "dependsOn": [
            "api"
          ]
        },
        {
          "id": "api",
          "kind": "service",
          "provider": "Workers",
          "input": "Alchemy",
          "revision": "a65b3e9",
          "retain": false,
          "dependsOn": [
            "rank"
          ]
        },
        {
          "id": "rank",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "a65b3e9",
          "retain": false,
          "dependsOn": [
            "index"
          ]
        },
        {
          "id": "index",
          "kind": "database",
          "provider": "Postgres",
          "input": "Helm",
          "revision": "v14",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "documents",
          "kind": "object-store",
          "provider": "R2",
          "input": "Alchemy",
          "revision": "v14",
          "retain": true,
          "dependsOn": [
            "ingest"
          ]
        },
        {
          "id": "ingest",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "a65b3e9",
          "retain": false,
          "dependsOn": [
            "index"
          ]
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/intelligence",
      "root": "systems/search",
      "commit": "a65b3e9",
      "invocation": "fixture-build/search/candidate",
      "inputs": [
        "Vercel",
        "Alchemy",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "search-baseline",
    "systemId": "search",
    "projectId": "intelligence",
    "system": "Search",
    "channel": "baseline",
    "revision": "9d4c008",
    "digest": "sha256:25a9e156df3e48ab71579864735f59767ecdeff365963de61f40643318d05487",
    "byteLength": 1498,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"search\",\n  \"source\": {\n    \"repository\": \"acme/intelligence\",\n    \"root\": \"systems/search\",\n    \"revision\": \"9d4c008\"\n  },\n  \"policy\": \"search-release/v14\",\n  \"datasetContract\": \"search-safe/v8\",\n  \"components\": [\n    {\n      \"id\": \"web\",\n      \"kind\": \"frontend\",\n      \"provider\": \"Vercel\",\n      \"input\": \"Vercel\",\n      \"revision\": \"9d4c008\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"api\"\n      ]\n    },\n    {\n      \"id\": \"api\",\n      \"kind\": \"service\",\n      \"provider\": \"Workers\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"9d4c008\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"rank\"\n      ]\n    },\n    {\n      \"id\": \"rank\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"9d4c008\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"index\"\n      ]\n    },\n    {\n      \"id\": \"index\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Helm\",\n      \"revision\": \"v14\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"documents\",\n      \"kind\": \"object-store\",\n      \"provider\": \"R2\",\n      \"input\": \"Alchemy\",\n      \"revision\": \"v14\",\n      \"retain\": true,\n      \"dependsOn\": [\n        \"ingest\"\n      ]\n    },\n    {\n      \"id\": \"ingest\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"9d4c008\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"index\"\n      ]\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "search",
      "source": {
        "repository": "acme/intelligence",
        "root": "systems/search",
        "revision": "9d4c008"
      },
      "policy": "search-release/v14",
      "datasetContract": "search-safe/v8",
      "components": [
        {
          "id": "web",
          "kind": "frontend",
          "provider": "Vercel",
          "input": "Vercel",
          "revision": "9d4c008",
          "retain": false,
          "dependsOn": [
            "api"
          ]
        },
        {
          "id": "api",
          "kind": "service",
          "provider": "Workers",
          "input": "Alchemy",
          "revision": "9d4c008",
          "retain": false,
          "dependsOn": [
            "rank"
          ]
        },
        {
          "id": "rank",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "9d4c008",
          "retain": false,
          "dependsOn": [
            "index"
          ]
        },
        {
          "id": "index",
          "kind": "database",
          "provider": "Postgres",
          "input": "Helm",
          "revision": "v14",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "documents",
          "kind": "object-store",
          "provider": "R2",
          "input": "Alchemy",
          "revision": "v14",
          "retain": true,
          "dependsOn": [
            "ingest"
          ]
        },
        {
          "id": "ingest",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "9d4c008",
          "retain": false,
          "dependsOn": [
            "index"
          ]
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/intelligence",
      "root": "systems/search",
      "commit": "9d4c008",
      "invocation": "fixture-build/search/baseline",
      "inputs": [
        "Vercel",
        "Alchemy",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "analytics-candidate",
    "systemId": "analytics",
    "projectId": "intelligence",
    "system": "Analytics",
    "channel": "candidate",
    "revision": "c39e10f",
    "digest": "sha256:ddb51a080a05f20ae58177df69c5bd7a4efa0f57331d0af5ab0a93c485877a90",
    "byteLength": 1519,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"analytics\",\n  \"source\": {\n    \"repository\": \"acme/intelligence\",\n    \"root\": \"systems/analytics\",\n    \"revision\": \"c39e10f\"\n  },\n  \"policy\": \"analytics-release/v21\",\n  \"datasetContract\": \"events-safe/v9\",\n  \"components\": [\n    {\n      \"id\": \"ingress\",\n      \"kind\": \"service\",\n      \"provider\": \"Lambda\",\n      \"input\": \"CDK\",\n      \"revision\": \"c39e10f\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"stream\"\n      ]\n    },\n    {\n      \"id\": \"stream\",\n      \"kind\": \"queue\",\n      \"provider\": \"Kinesis\",\n      \"input\": \"CDK\",\n      \"revision\": \"v21\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"aggregate\",\n        \"archive\"\n      ]\n    },\n    {\n      \"id\": \"aggregate\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"c39e10f\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"warehouse\"\n      ]\n    },\n    {\n      \"id\": \"warehouse\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v21\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"archive\",\n      \"kind\": \"object-store\",\n      \"provider\": \"S3\",\n      \"input\": \"CDK\",\n      \"revision\": \"v21\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"report\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"c39e10f\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"warehouse\"\n      ]\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "analytics",
      "source": {
        "repository": "acme/intelligence",
        "root": "systems/analytics",
        "revision": "c39e10f"
      },
      "policy": "analytics-release/v21",
      "datasetContract": "events-safe/v9",
      "components": [
        {
          "id": "ingress",
          "kind": "service",
          "provider": "Lambda",
          "input": "CDK",
          "revision": "c39e10f",
          "retain": false,
          "dependsOn": [
            "stream"
          ]
        },
        {
          "id": "stream",
          "kind": "queue",
          "provider": "Kinesis",
          "input": "CDK",
          "revision": "v21",
          "retain": false,
          "dependsOn": [
            "aggregate",
            "archive"
          ]
        },
        {
          "id": "aggregate",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "c39e10f",
          "retain": false,
          "dependsOn": [
            "warehouse"
          ]
        },
        {
          "id": "warehouse",
          "kind": "database",
          "provider": "Postgres",
          "input": "Terraform",
          "revision": "v21",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "archive",
          "kind": "object-store",
          "provider": "S3",
          "input": "CDK",
          "revision": "v21",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "report",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "c39e10f",
          "retain": false,
          "dependsOn": [
            "warehouse"
          ]
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/intelligence",
      "root": "systems/analytics",
      "commit": "c39e10f",
      "invocation": "fixture-build/analytics/candidate",
      "inputs": [
        "CDK",
        "Terraform",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  },
  {
    "id": "analytics-baseline",
    "systemId": "analytics",
    "projectId": "intelligence",
    "system": "Analytics",
    "channel": "baseline",
    "revision": "b875a23",
    "digest": "sha256:965dd4f928309112570bfd2371b458b5dd1c474e793768198c20ccf39e113cae",
    "byteLength": 1519,
    "mediaType": "application/vnd.branchline.system+json",
    "kind": "System manifest",
    "content": "{\n  \"schema\": \"branchline.system/v1\",\n  \"system\": \"analytics\",\n  \"source\": {\n    \"repository\": \"acme/intelligence\",\n    \"root\": \"systems/analytics\",\n    \"revision\": \"b875a23\"\n  },\n  \"policy\": \"analytics-release/v21\",\n  \"datasetContract\": \"events-safe/v9\",\n  \"components\": [\n    {\n      \"id\": \"ingress\",\n      \"kind\": \"service\",\n      \"provider\": \"Lambda\",\n      \"input\": \"CDK\",\n      \"revision\": \"b875a23\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"stream\"\n      ]\n    },\n    {\n      \"id\": \"stream\",\n      \"kind\": \"queue\",\n      \"provider\": \"Kinesis\",\n      \"input\": \"CDK\",\n      \"revision\": \"v21\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"aggregate\",\n        \"archive\"\n      ]\n    },\n    {\n      \"id\": \"aggregate\",\n      \"kind\": \"worker\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"b875a23\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"warehouse\"\n      ]\n    },\n    {\n      \"id\": \"warehouse\",\n      \"kind\": \"database\",\n      \"provider\": \"Postgres\",\n      \"input\": \"Terraform\",\n      \"revision\": \"v21\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"archive\",\n      \"kind\": \"object-store\",\n      \"provider\": \"S3\",\n      \"input\": \"CDK\",\n      \"revision\": \"v21\",\n      \"retain\": true,\n      \"dependsOn\": []\n    },\n    {\n      \"id\": \"report\",\n      \"kind\": \"service\",\n      \"provider\": \"Kubernetes\",\n      \"input\": \"Helm\",\n      \"revision\": \"b875a23\",\n      \"retain\": false,\n      \"dependsOn\": [\n        \"warehouse\"\n      ]\n    }\n  ]\n}\n",
    "manifest": {
      "schema": "branchline.system/v1",
      "system": "analytics",
      "source": {
        "repository": "acme/intelligence",
        "root": "systems/analytics",
        "revision": "b875a23"
      },
      "policy": "analytics-release/v21",
      "datasetContract": "events-safe/v9",
      "components": [
        {
          "id": "ingress",
          "kind": "service",
          "provider": "Lambda",
          "input": "CDK",
          "revision": "b875a23",
          "retain": false,
          "dependsOn": [
            "stream"
          ]
        },
        {
          "id": "stream",
          "kind": "queue",
          "provider": "Kinesis",
          "input": "CDK",
          "revision": "v21",
          "retain": false,
          "dependsOn": [
            "aggregate",
            "archive"
          ]
        },
        {
          "id": "aggregate",
          "kind": "worker",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "b875a23",
          "retain": false,
          "dependsOn": [
            "warehouse"
          ]
        },
        {
          "id": "warehouse",
          "kind": "database",
          "provider": "Postgres",
          "input": "Terraform",
          "revision": "v21",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "archive",
          "kind": "object-store",
          "provider": "S3",
          "input": "CDK",
          "revision": "v21",
          "retain": true,
          "dependsOn": []
        },
        {
          "id": "report",
          "kind": "service",
          "provider": "Kubernetes",
          "input": "Helm",
          "revision": "b875a23",
          "retain": false,
          "dependsOn": [
            "warehouse"
          ]
        }
      ]
    },
    "provenance": {
      "builder": "branchline/demo-builder@1",
      "source": "acme/intelligence",
      "root": "systems/analytics",
      "commit": "b875a23",
      "invocation": "fixture-build/analytics/baseline",
      "inputs": [
        "CDK",
        "Terraform",
        "Helm"
      ],
      "attestation": "Unsigned synthetic provenance; no connected trust root",
      "builtAt": "2026-12-06T15:00:00Z"
    }
  }
];
  root.BranchlineArtifactFixtures=fixtures;
  if(typeof module==='object'&&module.exports)module.exports=fixtures;
})(typeof window==='undefined'?globalThis:window);
