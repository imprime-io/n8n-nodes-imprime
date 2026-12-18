# @imprime/n8n-nodes-imprime

This n8n community node generates PDFs from your [Imprime](https://imprime.io/) templates, with the data of your workflows.

**[Documentation](https://imprime.io/docs/n8n/setup/) · [Website](https://imprime.io/) · [Open the app](https://app.imprime.io/)**

You design a template once, in the Imprime editor or with an AI agent, and place variables where the content changes: texts, images, conditions and lists. The node fills them for each item of your workflow: invoices, badges, certificates, quotes, reports. Ten orders in, ten PDFs out.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Usage example](#usage-example)
- [Variables](#variables)
- [More examples](#more-examples)
- [Errors and limits](#errors-and-limits)
- [Compatibility](#compatibility)
- [Resources](#resources)
- [Version history](#version-history)

## Installation

You need the **Owner** or **Admin** role on your n8n instance.

1. In n8n, open **Instance settings → Community nodes** and click **Install**.
2. Enter the package name, tick the box to accept the risks, and click **Install**:

   ```
   @imprime/n8n-nodes-imprime
   ```

The node appears as **Imprime** in the nodes panel.

On n8n 3 and later, installing a community node that n8n hasn't verified requires this environment variable, followed by a restart of n8n:

```yaml
services:
  n8n:
    environment:
      - N8N_UNVERIFIED_PACKAGES_ENABLED=true
```

If your n8n runs in queue mode, install the package from the command line, as described in [n8n's documentation](https://docs.n8n.io/integrations/community-nodes/installation-and-management/manual-installation). See also n8n's [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

The node authenticates with an Imprime API key, sent in the `x-api-key` header.

### Create an API key in Imprime

1. Sign in to [Imprime](https://app.imprime.io/).
2. Click your avatar (top right), then **API Keys**.
3. Click **New key**, give it a name you'll recognize, such as `n8n`, and click **Create**.
4. Copy the key now: Imprime displays it only once.

### Create the credential in n8n

Create a credential of type **Imprime API**:

| Field        | What to enter                                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **API Key**  | The key you copied.                                                                                                                                                                 |
| **Base URL** | The address of the Imprime app the node talks to. Keep the default, `https://app.imprime.io`, unless you host Imprime yourself: then enter your instance's `PUBLIC_APP_URL`, such as `https://imprime.example.com`, without `/api`. |

Save: n8n tests the credential by listing your templates (`GET {Base URL}/api/templates`).

The node acts as the key's owner, so it only sees and renders that account's templates. To cut its access, [revoke the key](https://imprime.io/docs/automation/api-keys/#revoking-a-key) in **API Keys**.

On a self-hosted Imprime, the Base URL must be reachable from n8n. When n8n runs in a container, `localhost` is that container, not your machine.

## Operations

The node runs once per input item.

| Operation          | Returns                                                | Use it to                            |
| ------------------ | ------------------------------------------------------ | ------------------------------------ |
| **Generate PDF**   | The PDF, as a binary field                             | Email, store or print the document   |
| **Create Preview** | A link to the document in Imprime, valid for 24 hours  | Check the document before it is sent |

Both take a **Template** and its **Variables**. Choose the template:

- **From List**: search your templates by title or code.
- **By ID**: the last part of the editor's URL, `/editor/{id}`.
- **By Code**: the code set next to the template's title in the editor, such as `INVOICE`. It moves with the template when you export it from one Imprime instance and import it into another.

### Generate PDF

The PDF is in the binary field `data`, named after the template's title (`Invoice.pdf`). The item's JSON describes it:

```json
{
  "fileName": "Invoice.pdf",
  "templateId": "6ada52d12b452e53f3c518e3",
  "generationTime": 893,
  "warnings": []
}
```

`generationTime` is the rendering time, in milliseconds. `warnings` lists the content that didn't fit on its page and was left out of the PDF, usually a list longer than the room left for it:

```json
[{ "code": "CONTENT_OFF_PAGE", "page": 2, "shapes": 3, "message": "Page 2: 3 shapes start beyond the edge of the page and are left out of the PDF." }]
```

| Option                       | Effect                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| **Put Output File in Field** | The binary field that receives the PDF. Default: `data`                                |
| **Treat Warnings as Errors** | Fail the item when content is left out, instead of returning the PDF. Off by default  |

### Create Preview

The node returns a link instead of a file:

```json
{
  "url": "https://app.imprime.io/preview/6b1f0c2e9d4a7b0012ab34cd",
  "expiresAt": "2026-11-04T14:00:00.000Z",
  "pageCount": 3,
  "warnings": []
}
```

Use it for a review step: post the link in Slack or in an email to yourself, wait for an approval, then generate the PDF. The link opens only for the template's owner, signed in to Imprime, so don't send it to a customer: send the PDF.

## Usage example

Generate an invoice for each order received by a **Webhook** node.

**1. The input item.** Each order arrives as JSON:

```json
{
  "client": "Dunder Mifflin",
  "date": "December 18, 2026",
  "discount": false,
  "lines": [
    { "label": "A4 copy paper", "price": "$85" },
    { "label": "Letterhead", "price": "$120" }
  ],
  "total": "$205.00"
}
```

**2. The Imprime node.**

- **Credential:** your Imprime API credential
- **Operation:** Generate PDF
- **Template:** By Code, `INVOICE` (or pick it From List)
- **Variables:** Map Each Column Manually. The node lists the template's variables; map each one to the item:

  | Variable   | Type    | Value                 |
  | ---------- | ------- | --------------------- |
  | `client`   | String  | `{{ $json.client }}`   |
  | `date`     | String  | `{{ $json.date }}`     |
  | `discount` | Boolean | `{{ $json.discount }}` |
  | `lines`    | List    | `{{ $json.lines }}`    |
  | `total`    | String  | `{{ $json.total }}`    |

  Here the item's fields are named after the variables, so **Map Automatically** would send them as they are, with the same result.

**3. The output.** One item per order, with the PDF in the binary field `data`:

```json
{
  "json": {
    "fileName": "Invoice.pdf",
    "templateId": "6ada52d12b452e53f3c518e3",
    "generationTime": 893,
    "warnings": []
  },
  "binary": {
    "data": { "fileName": "Invoice.pdf", "mimeType": "application/pdf" }
  }
}
```

**4. Next.** Attach the binary field `data` in a **Gmail** or **Send Email** node, or upload it with **Google Drive**.

## Variables

Once you've chosen a template, **Variables** lists its variables, with their type and default in their label, and marks the required ones. Fill them in one of two modes:

- **Map Each Column Manually**: give each variable a value, usually an expression such as `{{ $json.client }}`.
- **Map Automatically**: send the item's whole JSON. Fields are matched to variables by name, and names are case-sensitive. Imprime ignores the fields that match no variable.

| Type    | Value                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------- |
| String  | A text, inserted as it is. Format dates and amounts beforehand.                                           |
| Boolean | `true` or `false`. The strings `"true"` and `"false"` are converted.                                      |
| Image   | The name of a binary field that holds a PNG or JPEG, such as `data`, or a data URL (`data:image/png;base64,…`) |
| List    | An array of objects, whose keys are the list's fields: `[{ "label": "A4 copy paper", "price": "$85" }]`   |

A variable left empty is not sent, so the template's default applies. `false` is a value, not an empty one.

**Images.** The node reads the binary field you name and sends the file to Imprime. It doesn't accept a link: download the image first, with an **HTTP Request** node whose **Response Format** is **File**. Convert other formats, such as WebP, to PNG or JPEG with the **Edit Image** node. Inside a list item, an image must be a data URL.

See [Variable values](https://imprime.io/docs/api/variables-reference/) in the Imprime docs for the details.

## More examples

- **Badges from a spreadsheet:** Google Sheets (Get Row(s)) → HTTP Request (download each photo as a file) → Imprime (Generate PDF, `photo` mapped to the binary field `data`) → Google Drive (Upload).
- **Approve an invoice before it is sent:** Webhook → Imprime (Create Preview) → Slack (Send and Wait for Response, approval) → If (approved) → Imprime (Generate PDF) → Gmail (Send, with the PDF attached).
- **Quotes from an AI agent:** add Imprime as a tool of the **AI Agent** node, with **Create Preview**, and let the model fill each variable with `$fromAI()`. The agent answers with the link to the document. (An agent gets the JSON of its tools, not their files: generate the PDF in a node after the agent.)

Each one is described step by step in [Example workflows](https://imprime.io/docs/n8n/workflows/).

## Errors and limits

When Imprime refuses a request, the node shows Imprime's own message, which names the value at fault, such as `Variable "lines[1].label" is longer than its max length of 24 characters`. The error code and a hint to fix it are in the description.

| Code                        | When                                                                  |
| --------------------------- | --------------------------------------------------------------------- |
| `REQUIRED_VARIABLE_MISSING` | A required variable, or a required field of a list item, has no value |
| `VARIABLE_TOO_LONG`         | A text is longer than the variable's max length                       |
| `VARIABLE_TOO_MANY_ITEMS`   | A list has more items than its max                                    |
| `INVALID_IMAGE_VALUE`       | An image is not a PNG or JPEG                                         |
| `NO_PAGE_TO_EXPORT`         | Every page is hidden by its condition, or repeated over an empty list |
| `UNAUTHENTICATED`           | The API key is wrong or revoked                                       |
| `TEMPLATE_NOT_FOUND`        | Unknown template, or one that belongs to another account              |

By default, the first error stops the workflow. To go on with the other items, set **Settings → On Error** to **Continue**: the failed items then come out with an `error` and a `description` instead of a PDF.

Limits:

- The node renders its items one after another, at about a second each.
- An account renders 2 PDFs at a time. When Imprime is busy (`429 EXPORT_BUSY`), the node waits 1 s, 2 s, 3 s, then 4 s, and tries again, up to 5 attempts in all.
- The values of an item are limited to 10 MB, images included, once base64-encoded. The node checks this before sending.
- Imprime stops a render after 30 seconds.

## Compatibility

Tested with n8n 3.5.6. The node has no runtime dependency.

## Resources

- [Install & connect](https://imprime.io/docs/n8n/setup/)
- [The Imprime node](https://imprime.io/docs/n8n/node/)
- [Example workflows](https://imprime.io/docs/n8n/workflows/)
- [Imprime REST API](https://imprime.io/docs/api/overview/)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## Version history

### 1.0.1

The README documents the installation, the credential and a usage example.

### 1.0.0

First stable version. The documentation moves to [imprime.io/docs/n8n](https://imprime.io/docs/n8n/setup/).

### 0.2.0

First release: the Generate PDF and Create Preview operations.

## License

[MIT](./LICENSE.md)
