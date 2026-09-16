import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const telanganaDistricts = [
    {
        name: 'Hyderabad',
        nameTE: 'హైదరాబాద్',
        constituencies: ['Jubilee Hills', 'Khairatabad', 'Secunderabad', 'Nampally', 'Goshamahal'],
    },
    {
        name: 'Rangareddy',
        nameTE: 'రంగారెడ్డి',
        constituencies: ['Serilingampally', 'Rajendranagar', 'Chevella', 'Maheshwaram', 'Ibrahimpatnam'],
    },
    {
        name: 'Medchal-Malkajgiri',
        nameTE: 'మేడ్చల్-మల్కాజిగిరి',
        constituencies: ['Malkajgiri', 'Medchal', 'Quthbullapur', 'Kukatpally', 'Uppal'],
    },
    {
        name: 'Warangal',
        nameTE: 'వరంగల్',
        constituencies: ['Warangal East', 'Warangal West', 'Wardhannapet', 'Parkal', 'Narsampet'],
    },
    {
        name: 'Karimnagar',
        nameTE: 'కరీంనగర్',
        constituencies: ['Karimnagar', 'Choppadandi', 'Manakondur', 'Huzurabad', 'Husnabad'],
    },
    {
        name: 'Nizamabad',
        nameTE: 'నిజామాబాద్',
        constituencies: ['Nizamabad Urban', 'Nizamabad Rural', 'Bodhan', 'Balkonda', 'Armoor'],
    },
    {
        name: 'Khammam',
        nameTE: 'ఖమ్మం',
        constituencies: ['Khammam', 'Palair', 'Madhira', 'Wyra', 'Sathupalli'],
    },
    {
        name: 'Nalgonda',
        nameTE: 'నల్గొండ',
        constituencies: ['Nalgonda', 'Munugode', 'Nakrekal', 'Miryalaguda', 'Devarakonda'],
    },
    {
        name: 'Mahabubnagar',
        nameTE: 'మహబూబ్‌నగర్',
        constituencies: ['Mahabubnagar', 'Jadcherla', 'Devarkadra', 'Narayanpet', 'Makthal'],
    },
    {
        name: 'Siddipet',
        nameTE: 'సిద్దిపేట',
        constituencies: ['Siddipet', 'Dubbak', 'Gajwel', 'Husnabad'],
    },
];

async function upsertSetting(key: string, value: string) {
    await prisma.appSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
    });
}

async function main() {
    console.log('Seeding Telangana demo data...');

    await upsertSetting('auto_approve_posts', 'false');
    await upsertSetting('default_state', 'Telangana');
    await upsertSetting('submission_review_required', 'true');

    await prisma.event.deleteMany({ where: { state: 'Andhra Pradesh' } });
    await prisma.user.updateMany({
        where: { state: 'Andhra Pradesh' },
        data: { state: 'Telangana', district: null, constituency: null },
    });
    await prisma.state.deleteMany({ where: { name: 'Andhra Pradesh' } });

    const telanganaState = await prisma.state.upsert({
        where: { name: 'Telangana' },
        update: { nameTE: 'తెలంగాణ' },
        create: { name: 'Telangana', nameTE: 'తెలంగాణ' },
    });

    const districtIds: Record<string, string> = {};
    for (const districtData of telanganaDistricts) {
        const district = await prisma.district.upsert({
            where: {
                stateId_name: { stateId: telanganaState.id, name: districtData.name },
            },
            update: { nameTE: districtData.nameTE },
            create: {
                name: districtData.name,
                nameTE: districtData.nameTE,
                stateId: telanganaState.id,
            },
        });

        districtIds[districtData.name] = district.id;

        for (const constituencyName of districtData.constituencies) {
            await prisma.constituency.upsert({
                where: {
                    districtId_name: { districtId: district.id, name: constituencyName },
                },
                update: {},
                create: {
                    name: constituencyName,
                    districtId: district.id,
                },
            });
        }
    }
    console.log('Telangana districts and constituencies ready');

    const passwordHash = await bcrypt.hash('demo123', 12);
    const users = [
        {
            mobile: '9999900000',
            name: 'Telangana Super Admin',
            role: 'SUPER_ADMIN' as const,
            district: 'Hyderabad',
            constituency: 'Jubilee Hills',
        },
        {
            mobile: '9999900001',
            name: 'State Publishing Admin',
            role: 'ADMIN' as const,
            district: 'Hyderabad',
            constituency: 'Khairatabad',
        },
        {
            mobile: '9999900002',
            name: 'Hyderabad Sub Admin',
            role: 'ADMIN' as const,
            district: 'Hyderabad',
            constituency: 'Secunderabad',
        },
        {
            mobile: '9999900003',
            name: 'Warangal Sub Admin',
            role: 'ADMIN' as const,
            district: 'Warangal',
            constituency: 'Warangal East',
        },
        {
            mobile: '9999900004',
            name: 'Telangana Leader',
            role: 'LEADER' as const,
            district: 'Karimnagar',
            constituency: 'Karimnagar',
        },
        {
            mobile: '9999900005',
            name: 'Hyderabad Submitter',
            role: 'CADRE' as const,
            district: 'Hyderabad',
            constituency: 'Jubilee Hills',
        },
        {
            mobile: '9999900006',
            name: 'Nizamabad Submitter',
            role: 'CADRE' as const,
            district: 'Nizamabad',
            constituency: 'Nizamabad Urban',
        },
    ];

    const createdUsers: Record<string, { id: string }> = {};
    for (const user of users) {
        createdUsers[user.mobile] = await prisma.user.upsert({
            where: { mobile: user.mobile },
            update: {
                name: user.name,
                passwordHash,
                role: user.role,
                state: 'Telangana',
                district: user.district,
                constituency: user.constituency,
                isActive: true,
                canPost: true,
            },
            create: {
                name: user.name,
                mobile: user.mobile,
                passwordHash,
                role: user.role,
                state: 'Telangana',
                district: user.district,
                constituency: user.constituency,
                isActive: true,
                canPost: true,
            },
            select: { id: true },
        });
    }
    console.log('Demo users ready');

    await prisma.leaderProfile.upsert({
        where: { userId: createdUsers['9999900004'].id },
        update: {
            slug: 'telangana-leader',
            designation: 'Telangana Spokesperson',
            constituency: 'Karimnagar',
            bio: 'Focused on Telangana cadre coordination, public outreach, and digital communication.',
            isVerified: true,
        },
        create: {
            userId: createdUsers['9999900004'].id,
            slug: 'telangana-leader',
            designation: 'Telangana Spokesperson',
            constituency: 'Karimnagar',
            bio: 'Focused on Telangana cadre coordination, public outreach, and digital communication.',
            socialLinks: {
                youtube: 'https://youtube.com/@TDP',
                facebook: 'https://facebook.com/TDP',
                instagram: 'https://instagram.com/tdp',
            },
            isVerified: true,
        },
    });

    const inviteCodes = [
        { code: 'TG-CADRE', role: 'CADRE' as const },
        { code: 'TG-LEADER', role: 'LEADER' as const },
        { code: 'TG-ADMIN', role: 'ADMIN' as const },
    ];

    for (const invite of inviteCodes) {
        await prisma.inviteCode.upsert({
            where: { code: invite.code },
            update: { role: invite.role, createdById: createdUsers['9999900000'].id },
            create: {
                code: invite.code,
                role: invite.role,
                createdById: createdUsers['9999900000'].id,
            },
        });
    }

    const existingTelanganaEvents = await prisma.event.count({ where: { state: 'Telangana' } });
    if (existingTelanganaEvents === 0) {
        await prisma.event.createMany({
            data: [
                {
                    title: 'Hyderabad community outreach drive',
                    category: 'OUTREACH',
                    description: 'Cadre volunteers met local residents in Jubilee Hills and collected public feedback for issue tracking.',
                    state: 'Telangana',
                    district: 'Hyderabad',
                    constituency: 'Jubilee Hills',
                    userId: createdUsers['9999900005'].id,
                    status: 'APPROVED',
                    language: 'en',
                },
                {
                    title: 'Warangal booth coordination meeting',
                    category: 'MEETING',
                    description: 'Local teams reviewed booth-level communication plans and social media reporting responsibilities.',
                    state: 'Telangana',
                    district: 'Warangal',
                    constituency: 'Warangal East',
                    userId: createdUsers['9999900003'].id,
                    status: 'APPROVED',
                    language: 'en',
                },
                {
                    title: 'Nizamabad welfare camp report',
                    category: 'WELFARE',
                    description: 'District volunteers documented a local welfare support camp and prepared media updates for approval.',
                    state: 'Telangana',
                    district: 'Nizamabad',
                    constituency: 'Nizamabad Urban',
                    userId: createdUsers['9999900006'].id,
                    status: 'PENDING',
                    language: 'en',
                },
            ],
        });
    }

    const existingMediaBytes = await prisma.mediaByte.count({
        where: { userId: createdUsers['9999900004'].id },
    });
    if (existingMediaBytes === 0) {
        await prisma.mediaByte.create({
            data: {
                videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                videoType: 'youtube',
                message: 'Message to Telangana cadre about coordinated digital outreach.',
                language: 'en',
                userId: createdUsers['9999900004'].id,
            },
        });
    }

    console.log('');
    console.log('DEMO CREDENTIALS');
    console.log('SUPER ADMIN:      9999900000 / demo123');
    console.log('STATE ADMIN:      9999900001 / demo123');
    console.log('HYD SUB ADMIN:    9999900002 / demo123');
    console.log('WARANGAL ADMIN:   9999900003 / demo123');
    console.log('LEADER:           9999900004 / demo123');
    console.log('SUBMITTER 1:      9999900005 / demo123');
    console.log('SUBMITTER 2:      9999900006 / demo123');
    console.log('INVITE CODES:     TG-CADRE, TG-LEADER, TG-ADMIN');
}

main()
    .catch((error) => {
        console.error(error);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
