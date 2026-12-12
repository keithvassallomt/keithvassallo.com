---
title: Cheaper cloud exits are not enough
description: 'A hypothetical AWS-to-Azure move shows why cheaper cloud exits aren''t enough: the app must work without gaining access it doesn''t need.'
pubDate: 2026-12-12
category: policy
tags:
  - Cloud
  - AWS
  - Azure
  - Data Act
  - Interoperability
cover: ./cover.webp
coverAlt: A paper report with a brass padlock clipped to one corner crossing a narrow bridge between two clouds.
share:
  linkedin: |-
    A cloud exit needs to move the job, not just the CSV.

    The European Commission designated AWS and Azure as cloud gatekeepers on 8th December 2026. Separately, the Data Act prohibits charges for regulated switching from 12th January 2027. Both matter, but a cheaper download isn't the result worth stopping at.

    A hypothetical AWS-to-Azure report app makes the requirement concrete: read its reports, remain unable to overwrite or delete them, and keep unrelated data private. Along the way, Azure's ordinary Reader role demonstrates why apparently straightforward words need quite so much documentation.

    AWS and Azure should make useful work portable with its access restrictions intact. Making everything public would give a lovely migration demo and a rubbish result.

    #CloudComputing #Interoperability #DataAct #DMA
  x: Cheaper cloud exits are welcome. A working app is rather more useful. A hypothetical AWS-to-Azure move asks whether ‘read the report, don't overwrite it’ survives the trip. Apparently, Reader needs explaining.
  bluesky: Getting the CSV out is the easy bit. A hypothetical AWS-to-Azure move shows why cloud-exit reform must preserve what an app can do and what it mustn't.
  threads: 'Give a report app Reader access and it should read the report. A reasonable guess, but Azure needs a more specific role. This hypothetical AWS-to-Azure move shows why cheaper cloud exits aren''t enough: the app must work without gaining permission to change reports or inspect unrelated private data.'
  mastodon: |-
    A cheaper download isn't enough of a cloud exit.

    A hypothetical AWS-to-Azure report app shows what needs to survive: reading its reports, no permission to overwrite or delete them, and no access to unrelated private data. Ordinary Reader turns out to need rather more explanation than the name suggests.

    #CloudComputing #Interoperability #DataAct #DigitalMarketsAct
  facebook: 'Getting the CSV out is the easy bit. This hypothetical AWS-to-Azure move shows what cloud-exit reform should deliver: a working app that still can''t overwrite its reports or read unrelated private data. Apparently, ‘read-only’ needs a little paperwork.'
---

A cloud exit isn't much use to you if the files arrive but the application can't read them. I welcome cheaper exits, but AWS and Azure should have to make useful work portable with its access restrictions intact. Downloading a CSV is a fairly modest definition of freedom.

On 8th December 2026, the [European Commission designated Amazon's AWS and Microsoft's Azure as gatekeepers](https://digital-markets-act.ec.europa.eu/commission-designates-amazons-and-microsofts-cloud-services-under-digital-markets-act-2026-12-08_en) under the Digital Markets Act (DMA), the first cloud computing services to receive that designation. They have six months to comply with the relevant obligations.

Separately, the EU Data Act prohibits switching charges for the regulated switching process from 12th January 2027. This week's designation didn't create that deadline. To see why neither announcement should be judged by the price of a download alone, let's move a hypothetical report-viewing application whose extravagant requirement is to read a CSV without being allowed to destroy it.

## Moving our read-only report app

Our application lists the reports in a dedicated private store and displays their contents, including `reports.csv`. It must not upload, overwrite or delete reports, or read an unrelated private store. We're asking it to show the figures, not ~~improve~~ replace them.

We start on Amazon S3 and move to Azure Blob Storage. For this exercise, the sample files have been transferred and the application has been adapted to Azure's API. Now we need to give it the right access at its destination.

Here's the intended setup:

| Requirement | AWS | Azure |
| --- | --- | --- |
| Identify the application | Workload IAM role using temporary credentials | Managed identity |
| List the reports | `s3:ListBucket` on the dedicated reports bucket | `Storage Blob Data Reader` scoped to the reports container |
| Read the reports | `s3:GetObject` on that bucket's objects | The same container-scoped data-reader role |

Both stores stay private, and our example has no other grants to the data.

On AWS, listing the bucket and reading its objects are [separate permissions on separate resources](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-policy-language-overview.html). `s3:ListBucket` applies to the bucket; `s3:GetObject` applies to the objects inside it. Those grants let our application find and read the reports without granting uploads or deletion.

There are two questions here. **Authentication** establishes who is making the request: our report application. **Authorisation** decides what that identity may do: read these reports, but leave them unchanged.

If you can identify the caller, you still need to decide what it may do. The UK's Competition and Markets Authority (CMA) [identified translating authorisation logic between providers](https://assets.publishing.service.gov.uk/media/6ad1cb60e5db84746b4796d1/Update_on_cloud_actions_-_covering_March_to_October_2026.pdf) as a switching difficulty. Identity federation can help identify the caller whilst leaving us to translate what that caller is allowed to do.

For our app, that translation has a very plain goal: keep the report readable and everything else restricted. The provider vocabulary can change. The requirement shouldn't.

## Giving Reader permission to read

Now, let's make the apparently reckless assumption that an Azure role called `Reader` will let our application read its report. Our hypothetical setup goes like this:

1. Assign ordinary `Reader` to the application's managed identity.
2. Ask the app to fetch `reports.csv` using its Microsoft Entra credentials.
3. Discover that this assignment hasn't granted permission to read the blob contents.

The report is there. The identity is recognised. The read still isn't authorised.

Azure's ordinary `Reader` role lets an identity view management resources. Reading the data inside a blob requires a data permission. Azure [distinguishes management actions from data actions](https://learn.microsoft.com/en-us/azure/role-based-access-control/role-definitions), so seeing the storage resource and reading its contents are different permissions.

Let's fix the actual mistake:

- Replace `Reader` with `Storage Blob Data Reader` for the application's managed identity.
- Scope the assignment to the dedicated reports container.
- Leave the container private.

Microsoft supports [blob-data role assignments at container scope](https://learn.microsoft.com/en-us/azure/storage/blobs/assign-azure-role-data-access). That gives our application the list/read behaviour it needs without granting report writes or deletion.

Choosing `Storage Blob Data Contributor` would also get us past the failed read, but [it permits writes and deletion too](https://learn.microsoft.com/en-us/azure/role-based-access-control/built-in-roles/storage). We'd have fixed ‘can't read the report’ by introducing ‘can replace the report’. I prefer fixes which don't contradict the job description.

Scope matters for the same reason. Assigning the role across the whole storage account is broader than our dedicated container. A narrow reader assignment also [doesn't remove permissions from a wider existing role](https://learn.microsoft.com/en-us/azure/role-based-access-control/overview), because Azure role assignments are additive.

So, if you apply this to an actual move, check all the application's effective grants. Adding read-only access doesn't make an identity read-only if it already has permission to write.

## Checking what survived the move

Our application can now have the right permissions on either provider. Before calling the move successful, I'd require the following decisions against the sample data:

| Identity | Operation | Required result on both clouds |
| --- | --- | --- |
| Report application | List the dedicated reports store | Allow |
| Report application | Read `reports.csv` | Allow |
| Report application | Upload or overwrite a report | Reject |
| Report application | Delete a report | Reject |
| Report application | Read an unrelated private store | Reject |
| Separate identity without reports access | Read `reports.csv` | Reject |

We check the application rows as the intended workload identity, not as whoever administers the account. For the last row, we use a separate unprivileged identity. Otherwise, you learn what the person doing the migration can access, rather than what the application can access.

Check the report contents as well. Successfully retrieving the wrong CSV doesn't become a success because there wasn't an error message.

Of course, making everything public would produce a lovely demonstration of the first two rows and a spectacularly rubbish result on the last one. Granting contributor access would fail the write and delete requirements. **Broader access is a failed result, not a migration fix.**

Alongside those checks, I'd record:

- What application and permission changes the move needed.
- How long the move and verification took.
- What still relied on the old provider afterwards.

That tells us whether our app has actually left usefully. As its features grow, the checks grow with them, but even this tiny example gives us more to judge than whether the download completed.

## What AWS and Azure need to deliver

The Data Act already addresses more than the postage on our CSV. I want its technical ambition demonstrated, not lost behind a discussion about transfer charges.

[Article 29(1)](https://eur-lex.europa.eu/eli/reg/2023/2854/oj/eng/pdf) says that, from 12th January 2027, providers:

> shall not impose any switching charges on the customer for the switching process

That prohibition doesn't cover every expense involved in moving. The definition excludes standard service fees and early termination penalties. Separate parallel use of providers can also still attract egress charges, [limited to incurred data-transfer costs](https://www.acm.nl/en/publications/acm-publishes-guidelines-regarding-switching-cloud-services).

For the infrastructure services it covers, Article 30(1) requires providers to ‘take all reasonable measures in their power’ to facilitate functional equivalence after switching to the same service type. The [Commission explains functional equivalence](https://digital-strategy.ec.europa.eu/en/factpages/data-act-explained) as materially comparable results for shared features given the same input.

That's the sort of promise I'd want demonstrated with our report app: the same report remains readable, writes remain forbidden, and unrelated data stays private. The law sets the obligation; the table above is my proposed engineering yardstick for judging the move.

The Commission's separate investigation into whether existing DMA obligations adequately address cloud practices remains ongoing. Meanwhile, the CMA's UK work is separate from these EU rules. Its [developer call for evidence on IAM and Kubernetes](https://www.gov.uk/government/calls-for-evidence/developer-experience-with-iam-and-kubernetes), published on 19th November, is now marked closed. That exercise hasn't delivered a cross-cloud permissions standard.

Different internals and new features are fine; they don't excuse making basic shared behaviour impractical to move. Our app needs a way to preserve a small set of permissions and restrictions, not identical products or an automatic translator for every policy anyone has ever written.

[Amazon argues that the Data Act already addresses switching, portability and interoperability](https://www.aboutamazon.eu/news/policy/why-applying-the-DMA-to-cloud-would-regulate-away-EU-competitiveness-and-resiliency), and says it intends to appeal the designation. If the existing route is enough, demonstrate that a move like this passes without broader access or an unreasonable amount of work. That's a useful answer to the problem our application faces.

I welcome these reforms, but if you want a real choice of provider, cheaper exports alone are nowhere near enough. AWS and Azure should make it practical to move useful applications with their access restrictions intact. I'd judge success by our app reading its report at the destination whilst remaining unable to overwrite it or inspect unrelated private data.

I had hoped reading a CSV would involve less European legislation.
